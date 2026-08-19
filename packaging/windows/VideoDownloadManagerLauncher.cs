using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace VideoDownloadManager.Launcher
{
    internal sealed class LauncherOptions
    {
        public bool NoBrowser;
        public bool SmokeTest;
        public string DataDirectory;
        public int? Port;

        public static LauncherOptions Parse(string[] args)
        {
            var result = new LauncherOptions();
            for (var index = 0; index < args.Length; index++)
            {
                var argument = args[index];
                if (string.Equals(argument, "--no-browser", StringComparison.OrdinalIgnoreCase))
                {
                    result.NoBrowser = true;
                }
                else if (string.Equals(argument, "--smoke-test", StringComparison.OrdinalIgnoreCase))
                {
                    result.SmokeTest = true;
                    result.NoBrowser = true;
                }
                else if (string.Equals(argument, "--data-dir", StringComparison.OrdinalIgnoreCase) && index + 1 < args.Length)
                {
                    result.DataDirectory = Path.GetFullPath(args[++index]);
                }
                else if (string.Equals(argument, "--port", StringComparison.OrdinalIgnoreCase) && index + 1 < args.Length)
                {
                    int port;
                    if (!int.TryParse(args[++index], out port) || port < 1 || port > 65535)
                    {
                        throw new ArgumentException("--port must be an integer between 1 and 65535.");
                    }
                    result.Port = port;
                }
                else
                {
                    throw new ArgumentException("Unknown launcher argument: " + argument);
                }
            }
            return result;
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            LauncherOptions options;
            try
            {
                options = LauncherOptions.Parse(args);
            }
            catch (Exception error)
            {
                MessageBox.Show(error.Message, "Video Download Manager", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 2;
            }

            var stateRoot = ServerLauncher.ResolveStateRoot(options.DataDirectory);
            Mutex mutex = null;
            var ownsMutex = false;
            try
            {
                mutex = new Mutex(false, ServerLauncher.CreateMutexName(stateRoot));
                try
                {
                    ownsMutex = mutex.WaitOne(0, false);
                }
                catch (AbandonedMutexException)
                {
                    ownsMutex = true;
                }

                if (!ownsMutex)
                {
                    return ActivateExistingInstance(options, stateRoot);
                }

                using (var launcher = new ServerLauncher(options))
                {
                    launcher.Start();
                    if (options.SmokeTest)
                    {
                        var ready = launcher.WaitUntilReady(TimeSpan.FromSeconds(30)) && launcher.VerifyFrontend();
                        var stopped = launcher.Stop();
                        var fullyStopped = launcher.WaitUntilStopped(TimeSpan.FromSeconds(5));
                        return ready && stopped && fullyStopped ? 0 : 1;
                    }

                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    Application.Run(new TrayContext(launcher, options.NoBrowser));
                    return 0;
                }
            }
            catch (Exception error)
            {
                WriteEmergencyLog(options.DataDirectory, error);
                if (!options.SmokeTest && !options.NoBrowser)
                {
                    MessageBox.Show(
                        "启动失败：" + error.Message + Environment.NewLine + "请查看本地数据目录中的 logs\\launcher.log。",
                        "Video Download Manager",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
                return 1;
            }
            finally
            {
                if (ownsMutex && mutex != null)
                {
                    try { mutex.ReleaseMutex(); } catch (ApplicationException) { }
                }
                if (mutex != null) mutex.Dispose();
            }
        }

        private static int ActivateExistingInstance(LauncherOptions options, string stateRoot)
        {
            var portFile = Path.Combine(stateRoot, "run", "launcher.port");
            var deadline = DateTime.UtcNow.AddSeconds(30);
            while (DateTime.UtcNow < deadline)
            {
                int port;
                try
                {
                    if (File.Exists(portFile) &&
                        int.TryParse(File.ReadAllText(portFile).Trim(), out port) &&
                        port >= 1 && port <= 65535 &&
                        ServerLauncher.IsHealthy(port))
                    {
                        if (options.SmokeTest && !ServerLauncher.VerifyFrontend(port)) return 1;
                        if (!options.NoBrowser && !ServerLauncher.TryOpenWithShell("http://127.0.0.1:" + port + "/")) return 1;
                        return 0;
                    }
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                Thread.Sleep(250);
            }

            if (!options.SmokeTest && !options.NoBrowser)
            {
                MessageBox.Show(
                    "已检测到运行中的实例，但后台服务尚未就绪。请稍后重试。",
                    "Video Download Manager",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
            }
            return 1;
        }

        private static void WriteEmergencyLog(string configuredDataDirectory, Exception error)
        {
            try
            {
                var stateRoot = ServerLauncher.ResolveStateRoot(configuredDataDirectory);
                var logDirectory = Path.Combine(stateRoot, "logs");
                Directory.CreateDirectory(logDirectory);
                File.AppendAllText(
                    Path.Combine(logDirectory, "launcher.log"),
                    DateTime.UtcNow.ToString("O") + " " + error + Environment.NewLine,
                    Encoding.UTF8);
            }
            catch { }
        }
    }

    internal sealed class TrayContext : ApplicationContext
    {
        private readonly ServerLauncher launcher;
        private readonly NotifyIcon trayIcon;
        private readonly Control invoker;
        private int failureReported;
        private int exiting;
        private bool systemEventsRegistered;

        public TrayContext(ServerLauncher launcher, bool noBrowser)
        {
            this.launcher = launcher;
            invoker = new Control();
            invoker.CreateControl();
            var unusedHandle = invoker.Handle;

            var menu = new ContextMenuStrip();
            menu.Items.Add("打开首页", null, delegate { launcher.OpenHomePage(); });
            menu.Items.Add("打开默认下载目录", null, delegate { ServerLauncher.OpenWithShell(launcher.DownloadDirectory); });
            menu.Items.Add("查看日志", null, delegate { ServerLauncher.OpenWithShell(launcher.LogFile); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出", null, delegate { ExitThread(); });

            trayIcon = new NotifyIcon();
            trayIcon.Icon = SystemIcons.Application;
            trayIcon.Text = "Video Download Manager";
            trayIcon.ContextMenuStrip = menu;
            trayIcon.Visible = true;
            trayIcon.DoubleClick += delegate { launcher.OpenHomePage(); };

            Application.ApplicationExit += OnApplicationExit;
            try
            {
                SystemEvents.SessionEnding += OnSessionEnding;
                systemEventsRegistered = true;
            }
            catch (InvalidOperationException) { }

            launcher.UnexpectedExit += delegate(int exitCode)
            {
                if (Interlocked.Exchange(ref failureReported, 1) != 0) return;
                InvokeOnUi(delegate
                {
                    MessageBox.Show(
                        "后台服务已退出（代码 " + exitCode + "）。请查看日志：" + launcher.LogFile,
                        "Video Download Manager",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                    ExitThread();
                });
            };

            Task.Run(delegate
            {
                var ready = launcher.WaitUntilReady(TimeSpan.FromSeconds(30));
                InvokeOnUi(delegate
                {
                    if (!ready)
                    {
                        if (Interlocked.Exchange(ref failureReported, 1) == 0)
                        {
                            MessageBox.Show(
                                "服务未能在 30 秒内启动。请查看日志：" + launcher.LogFile,
                                "Video Download Manager",
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Error);
                        }
                        ExitThread();
                        return;
                    }
                    trayIcon.ShowBalloonTip(2500, "Video Download Manager", "服务已启动，可通过托盘菜单退出。", ToolTipIcon.Info);
                    if (!noBrowser) launcher.OpenHomePage();
                });
            });
        }

        private void InvokeOnUi(MethodInvoker action)
        {
            try
            {
                if (!invoker.IsDisposed) invoker.BeginInvoke(action);
            }
            catch (InvalidOperationException) { }
        }

        private void OnSessionEnding(object sender, SessionEndingEventArgs eventArgs)
        {
            launcher.Stop();
            InvokeOnUi(delegate { ExitThread(); });
        }

        private void OnApplicationExit(object sender, EventArgs eventArgs)
        {
            launcher.Stop();
        }

        protected override void ExitThreadCore()
        {
            if (Interlocked.Exchange(ref exiting, 1) != 0) return;
            Application.ApplicationExit -= OnApplicationExit;
            if (systemEventsRegistered)
            {
                try { SystemEvents.SessionEnding -= OnSessionEnding; } catch (InvalidOperationException) { }
                systemEventsRegistered = false;
            }
            trayIcon.Visible = false;
            launcher.Stop();
            trayIcon.Dispose();
            invoker.Dispose();
            base.ExitThreadCore();
        }
    }

    internal sealed class ServerLauncher : IDisposable
    {
        private static readonly Guid DownloadsFolderId = new Guid("374DE290-123F-4565-9164-39C4925E467B");
        private readonly LauncherOptions options;
        private readonly object logLock = new object();
        private readonly object stopLock = new object();
        private readonly HashSet<int> trackedProcessIds = new HashSet<int>();
        private readonly string baseDirectory;
        private readonly string stateRoot;
        private readonly string runDirectory;
        private readonly string signalFile;
        private readonly string portFile;
        private Process serverProcess;
        private StreamWriter logWriter;
        private JobObject processJob;
        private volatile bool stopping;
        private bool stopAttempted;
        private bool stopSucceeded;

        public event Action<int> UnexpectedExit;

        public int Port { get; private set; }
        public string DownloadDirectory { get; private set; }
        public string LogFile { get; private set; }

        public ServerLauncher(LauncherOptions options)
        {
            this.options = options;
            baseDirectory = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory);
            stateRoot = ResolveStateRoot(options.DataDirectory);
            runDirectory = Path.Combine(stateRoot, "run");
            signalFile = Path.Combine(runDirectory, "launcher-" + Process.GetCurrentProcess().Id + ".shutdown");
            portFile = Path.Combine(runDirectory, "launcher.port");
            DownloadDirectory = ResolveDownloadsDirectory(options, stateRoot);
            LogFile = Path.Combine(stateRoot, "logs", "server.log");
        }

        public static string ResolveStateRoot(string configuredDirectory)
        {
            var resolved = !string.IsNullOrWhiteSpace(configuredDirectory)
                ? Path.GetFullPath(configuredDirectory)
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VideoDownloadManager");
            resolved = Path.GetFullPath(resolved);
            var root = Path.GetPathRoot(resolved);
            while (resolved.Length > root.Length &&
                (resolved.EndsWith("\\", StringComparison.Ordinal) || resolved.EndsWith("/", StringComparison.Ordinal)))
            {
                resolved = resolved.Substring(0, resolved.Length - 1);
            }
            return resolved;
        }

        public static string CreateMutexName(string stateRoot)
        {
            var normalized = ResolveStateRoot(stateRoot).ToUpperInvariant();
            byte[] digest;
            using (var algorithm = SHA256.Create())
            {
                digest = algorithm.ComputeHash(Encoding.UTF8.GetBytes(normalized));
            }
            var suffix = new StringBuilder(32);
            for (var index = 0; index < 16; index++) suffix.Append(digest[index].ToString("x2"));
            return @"Global\VideoDownloadManager.DesktopLauncher." + suffix;
        }

        private static string ResolveDownloadsDirectory(LauncherOptions options, string stateRoot)
        {
            if (options.SmokeTest) return Path.Combine(stateRoot, "downloads");
            IntPtr knownFolderPath;
            if (SHGetKnownFolderPath(DownloadsFolderId, 0, IntPtr.Zero, out knownFolderPath) == 0)
            {
                try
                {
                    var resolved = Marshal.PtrToStringUni(knownFolderPath);
                    if (!string.IsNullOrWhiteSpace(resolved)) return Path.Combine(resolved, "VideoDownloadManager");
                }
                finally
                {
                    Marshal.FreeCoTaskMem(knownFolderPath);
                }
            }
            var userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (string.IsNullOrWhiteSpace(userProfile)) return Path.Combine(stateRoot, "downloads");
            return Path.Combine(userProfile, "Downloads", "VideoDownloadManager");
        }

        public void Start()
        {
            var nodeExecutable = Path.Combine(baseDirectory, "runtime", "node.exe");
            var serverEntry = Path.Combine(baseDirectory, "server", "dist", "index.js");
            var webEntry = Path.Combine(baseDirectory, "web", "dist", "index.html");
            RequireFile(nodeExecutable, "内置 Node.js 运行时缺失");
            RequireFile(serverEntry, "后端构建产物缺失");
            RequireFile(webEntry, "前端构建产物缺失");

            Directory.CreateDirectory(stateRoot);
            Directory.CreateDirectory(Path.Combine(stateRoot, "data"));
            Directory.CreateDirectory(Path.Combine(stateRoot, "logs"));
            Directory.CreateDirectory(runDirectory);
            Directory.CreateDirectory(DownloadDirectory);
            TryDelete(signalFile);

            var configFile = Path.Combine(stateRoot, ".env");
            var exampleConfig = Path.Combine(baseDirectory, ".env.example");
            if (!File.Exists(configFile) && File.Exists(exampleConfig)) File.Copy(exampleConfig, configFile, false);

            Port = SelectPort(options.Port ?? ReadConfiguredPort(configFile) ?? 4000, options.Port.HasValue);
            File.WriteAllText(portFile, Port.ToString(), Encoding.ASCII);

            try
            {
                logWriter = new StreamWriter(new FileStream(LogFile, FileMode.Append, FileAccess.Write, FileShare.ReadWrite), new UTF8Encoding(false));
                logWriter.AutoFlush = true;
            }
            catch
            {
                logWriter = null;
            }
            Log("Launcher starting from " + baseDirectory);

            var processStart = new ProcessStartInfo();
            processStart.FileName = nodeExecutable;
            processStart.Arguments = QuoteArgument(serverEntry);
            processStart.WorkingDirectory = baseDirectory;
            processStart.UseShellExecute = false;
            processStart.CreateNoWindow = true;
            processStart.RedirectStandardOutput = true;
            processStart.RedirectStandardError = true;

            var binDirectory = Path.Combine(baseDirectory, "bin");
            processStart.EnvironmentVariables["NODE_ENV"] = "production";
            processStart.EnvironmentVariables["HOST"] = "127.0.0.1";
            processStart.EnvironmentVariables["PORT"] = Port.ToString();
            processStart.EnvironmentVariables["DATABASE_PATH"] = Path.Combine(stateRoot, "data", "vdm.db");
            processStart.EnvironmentVariables["DOWNLOAD_DIR"] = DownloadDirectory;
            processStart.EnvironmentVariables["ENABLE_FILE_MANAGER"] = "true";
            processStart.EnvironmentVariables["VDM_ENV_FILE"] = configFile;
            processStart.EnvironmentVariables["VDM_SHUTDOWN_SIGNAL_FILE"] = signalFile;
            processStart.EnvironmentVariables["PATH"] =
                Path.Combine(baseDirectory, "runtime") + Path.PathSeparator +
                binDirectory + Path.PathSeparator +
                (Environment.GetEnvironmentVariable("PATH") ?? string.Empty);

            var ytdlp = Path.Combine(binDirectory, "yt-dlp.exe");
            if (File.Exists(ytdlp)) processStart.EnvironmentVariables["YTDLP_PATH"] = ytdlp;
            var ffmpeg = Path.Combine(binDirectory, "ffmpeg.exe");
            if (File.Exists(ffmpeg)) processStart.EnvironmentVariables["FFMPEG_PATH"] = binDirectory;
            if (options.SmokeTest) processStart.EnvironmentVariables["DOWNLOADER_MODE"] = "simulator";

            serverProcess = new Process();
            serverProcess.StartInfo = processStart;
            serverProcess.EnableRaisingEvents = true;
            serverProcess.OutputDataReceived += delegate(object sender, DataReceivedEventArgs eventArgs) { if (eventArgs.Data != null) Log(eventArgs.Data); };
            serverProcess.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs eventArgs) { if (eventArgs.Data != null) Log(eventArgs.Data); };
            var launchedProcess = serverProcess;
            serverProcess.Exited += delegate
            {
                if (!stopping)
                {
                    var handler = UnexpectedExit;
                    if (handler != null)
                    {
                        try { handler(launchedProcess.ExitCode); } catch { }
                    }
                }
            };

            if (!serverProcess.Start()) throw new InvalidOperationException("无法启动内置 Node.js 运行时");
            processJob = JobObject.TryCreate();
            if (processJob != null && !processJob.Assign(serverProcess))
            {
                Log("Warning: unable to assign the server process to the launcher job object.");
                processJob.Dispose();
                processJob = null;
            }
            serverProcess.BeginOutputReadLine();
            serverProcess.BeginErrorReadLine();
        }

        public bool WaitUntilReady(TimeSpan timeout)
        {
            var deadline = DateTime.UtcNow.Add(timeout);
            while (DateTime.UtcNow < deadline)
            {
                if (serverProcess == null || serverProcess.HasExited) return false;
                if (IsHealthy(Port)) return true;
                Thread.Sleep(250);
            }
            return false;
        }

        public static bool IsHealthy(int port)
        {
            if (port < 1 || port > 65535) return false;
            try
            {
                var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
                request.Method = "GET";
                request.Proxy = null;
                request.Timeout = 750;
                request.ReadWriteTimeout = 750;
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    return response.StatusCode == HttpStatusCode.OK;
                }
            }
            catch (WebException)
            {
                return false;
            }
        }

        public bool VerifyFrontend()
        {
            return VerifyFrontend(Port);
        }

        public static bool VerifyFrontend(int port)
        {
            if (port < 1 || port > 65535) return false;
            try
            {
                var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/");
                request.Method = "GET";
                request.Proxy = null;
                request.Timeout = 2000;
                request.ReadWriteTimeout = 2000;
                using (var response = (HttpWebResponse)request.GetResponse())
                using (var reader = new StreamReader(response.GetResponseStream()))
                {
                    var content = reader.ReadToEnd();
                    return response.StatusCode == HttpStatusCode.OK &&
                        content.IndexOf("id=\"root\"", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch (WebException)
            {
                return false;
            }
        }

        public void OpenHomePage()
        {
            OpenWithShell("http://127.0.0.1:" + Port + "/");
        }

        public static void OpenWithShell(string target)
        {
            TryOpenWithShell(target);
        }

        public static bool TryOpenWithShell(string target)
        {
            try
            {
                var startInfo = new ProcessStartInfo(target);
                startInfo.UseShellExecute = true;
                return Process.Start(startInfo) != null;
            }
            catch
            {
                return false;
            }
        }

        public bool Stop()
        {
            lock (stopLock)
            {
                if (stopSucceeded) return true;
                stopping = true;
                var process = serverProcess;
                var processId = TryGetProcessId(process);
                if (processId > 0) trackedProcessIds.Add(processId);

                try
                {
                    if (!stopAttempted && !IsProcessExited(process))
                    {
                        stopAttempted = true;
                        try
                        {
                            File.WriteAllText(signalFile, "shutdown", Encoding.ASCII);
                        }
                        catch (Exception error)
                        {
                            Log("Shutdown signal warning: " + error.Message);
                        }
                        WaitForProcessExit(process, 16000);
                    }
                    else
                    {
                        stopAttempted = true;
                    }
                }
                catch (Exception error)
                {
                    Log("Shutdown warning: " + error.Message);
                }
                finally
                {
                    try
                    {
                        TrackDescendants(processId);
                        if (processJob != null)
                        {
                            processJob.Dispose();
                            processJob = null;
                        }

                        var processExited = WaitForProcessExit(process, 3000);
                        var descendantsExited = WaitForTrackedProcessesExit(processId, 1000);
                        if (!processExited || !descendantsExited)
                        {
                            Log("Server did not stop cleanly; forcibly terminating its process tree.");
                            ForceTerminateProcessTree(processId, process);
                            processExited = WaitForProcessExit(process, 3000);
                            descendantsExited = WaitForTrackedProcessesExit(processId, 3000);
                        }

                        if (processExited) DrainProcessOutput(process);
                        else CancelProcessOutput(process);

                        var portReleased = WaitForPortRelease(Port, TimeSpan.FromSeconds(5));
                        stopSucceeded = processExited && descendantsExited && portReleased;
                        if (!stopSucceeded)
                        {
                            Log("Shutdown verification failed (process=" + processExited +
                                ", descendants=" + descendantsExited + ", port=" + portReleased + ").");
                        }
                    }
                    catch (Exception error)
                    {
                        Log("Forced shutdown warning: " + error.Message);
                        try
                        {
                            if (processJob != null) processJob.Dispose();
                        }
                        catch { }
                        processJob = null;
                        ForceTerminateProcessTree(processId, process);
                        stopSucceeded = IsProcessExited(process) &&
                            WaitForTrackedProcessesExit(processId, 3000) &&
                            WaitForPortRelease(Port, TimeSpan.FromSeconds(5));
                    }
                    finally
                    {
                        TryDelete(signalFile);
                        TryDelete(portFile);
                    }
                }
                return stopSucceeded;
            }
        }

        public bool WaitUntilStopped(TimeSpan timeout)
        {
            var deadline = DateTime.UtcNow.Add(timeout);
            do
            {
                if (IsProcessExited(serverProcess) &&
                    AreTrackedProcessesExited(TryGetProcessId(serverProcess)) &&
                    IsPortAvailable(Port)) return true;
                Thread.Sleep(100);
            }
            while (DateTime.UtcNow < deadline);
            return IsProcessExited(serverProcess) &&
                AreTrackedProcessesExited(TryGetProcessId(serverProcess)) &&
                IsPortAvailable(Port);
        }

        public void Dispose()
        {
            Stop();
            lock (stopLock)
            {
                if (processJob != null)
                {
                    processJob.Dispose();
                    processJob = null;
                }
                if (serverProcess != null) serverProcess.Dispose();
            }
            lock (logLock)
            {
                try { if (logWriter != null) logWriter.Dispose(); } catch { }
                logWriter = null;
            }
        }

        private void Log(string message)
        {
            try
            {
                lock (logLock)
                {
                    if (logWriter != null) logWriter.WriteLine(DateTime.UtcNow.ToString("O") + " " + message);
                }
            }
            catch { }
        }

        private void TrackDescendants(int rootProcessId)
        {
            if (rootProcessId <= 0) return;
            foreach (var processId in GetDescendantProcessIds(rootProcessId)) trackedProcessIds.Add(processId);
        }

        private void ForceTerminateProcessTree(int rootProcessId, Process rootProcess)
        {
            for (var attempt = 0; attempt < 2; attempt++)
            {
                TrackDescendants(rootProcessId);
                var processIds = new List<int>(trackedProcessIds);
                processIds.Reverse();
                foreach (var processId in processIds)
                {
                    if (processId != rootProcessId) TryKillProcess(processId);
                }
                if (!IsProcessExited(rootProcess))
                {
                    try { rootProcess.Kill(); } catch { }
                }
                WaitForProcessExit(rootProcess, 1500);
                if (AreTrackedProcessesExited(rootProcessId)) break;
            }
        }

        private bool WaitForTrackedProcessesExit(int rootProcessId, int timeoutMilliseconds)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMilliseconds);
            while (DateTime.UtcNow < deadline)
            {
                if (AreTrackedProcessesExited(rootProcessId)) return true;
                Thread.Sleep(100);
            }
            return AreTrackedProcessesExited(rootProcessId);
        }

        private bool AreTrackedProcessesExited(int rootProcessId)
        {
            foreach (var processId in trackedProcessIds)
            {
                if (processId != rootProcessId && IsProcessAlive(processId)) return false;
            }
            return true;
        }

        private static int TryGetProcessId(Process process)
        {
            if (process == null) return -1;
            try { return process.Id; } catch { return -1; }
        }

        private static bool IsProcessExited(Process process)
        {
            if (process == null) return true;
            try { return process.HasExited; } catch { return true; }
        }

        private static bool WaitForProcessExit(Process process, int timeoutMilliseconds)
        {
            if (IsProcessExited(process)) return true;
            try { return process.WaitForExit(timeoutMilliseconds); } catch { return IsProcessExited(process); }
        }

        private static void DrainProcessOutput(Process process)
        {
            if (process == null || !IsProcessExited(process)) return;
            try { process.WaitForExit(); } catch { }
        }

        private static void CancelProcessOutput(Process process)
        {
            if (process == null) return;
            try { process.CancelOutputRead(); } catch { }
            try { process.CancelErrorRead(); } catch { }
        }

        private static void TryKillProcess(int processId)
        {
            try
            {
                using (var process = Process.GetProcessById(processId))
                {
                    if (!process.HasExited)
                    {
                        process.Kill();
                        process.WaitForExit(2000);
                    }
                }
            }
            catch { }
        }

        private static bool IsProcessAlive(int processId)
        {
            try
            {
                using (var process = Process.GetProcessById(processId)) return !process.HasExited;
            }
            catch
            {
                return false;
            }
        }

        private static bool WaitForPortRelease(int port, TimeSpan timeout)
        {
            if (port < 1 || port > 65535) return true;
            var deadline = DateTime.UtcNow.Add(timeout);
            while (DateTime.UtcNow < deadline)
            {
                if (IsPortAvailable(port)) return true;
                Thread.Sleep(100);
            }
            return IsPortAvailable(port);
        }

        private static bool IsPortAvailable(int port)
        {
            if (port < 1 || port > 65535) return true;
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Server.ExclusiveAddressUse = true;
                listener.Start();
                return true;
            }
            catch (SocketException)
            {
                return false;
            }
            finally
            {
                if (listener != null) listener.Stop();
            }
        }

        private static List<int> GetDescendantProcessIds(int rootProcessId)
        {
            var result = new List<int>();
            if (rootProcessId <= 0) return result;
            var childrenByParent = new Dictionary<int, List<int>>();
            var snapshot = CreateToolhelp32Snapshot(2, 0);
            if (snapshot == InvalidHandleValue) return result;
            try
            {
                var entry = new ProcessEntry32();
                entry.Size = (uint)Marshal.SizeOf(typeof(ProcessEntry32));
                if (Process32First(snapshot, ref entry))
                {
                    do
                    {
                        var parent = unchecked((int)entry.ParentProcessId);
                        var child = unchecked((int)entry.ProcessId);
                        List<int> children;
                        if (!childrenByParent.TryGetValue(parent, out children))
                        {
                            children = new List<int>();
                            childrenByParent[parent] = children;
                        }
                        children.Add(child);
                    }
                    while (Process32Next(snapshot, ref entry));
                }
            }
            finally
            {
                CloseHandle(snapshot);
            }

            var pending = new Queue<int>();
            var seen = new HashSet<int>();
            pending.Enqueue(rootProcessId);
            seen.Add(rootProcessId);
            while (pending.Count > 0)
            {
                List<int> children;
                if (!childrenByParent.TryGetValue(pending.Dequeue(), out children)) continue;
                foreach (var child in children)
                {
                    if (!seen.Add(child)) continue;
                    result.Add(child);
                    pending.Enqueue(child);
                }
            }
            return result;
        }

        private static int? ReadConfiguredPort(string configFile)
        {
            try
            {
                if (!File.Exists(configFile)) return null;
                foreach (var line in File.ReadAllLines(configFile))
                {
                    var trimmed = line.Trim();
                    if (trimmed.StartsWith("PORT=", StringComparison.OrdinalIgnoreCase))
                    {
                        int port;
                        if (int.TryParse(trimmed.Substring(5).Trim(), out port) && port >= 1 && port <= 65535) return port;
                    }
                }
            }
            catch (IOException) { }
            return null;
        }

        private static int SelectPort(int preferredPort, bool exact)
        {
            var lastPort = exact ? preferredPort : Math.Min(65535, preferredPort + 20);
            for (var port = preferredPort; port <= lastPort; port++)
            {
                TcpListener listener = null;
                try
                {
                    listener = new TcpListener(IPAddress.Loopback, port);
                    listener.Start();
                    return port;
                }
                catch (SocketException)
                {
                    if (exact) throw new InvalidOperationException("端口 " + port + " 已被占用");
                }
                finally
                {
                    if (listener != null) listener.Stop();
                }
            }
            throw new InvalidOperationException("找不到可用的本地端口");
        }

        private static string QuoteArgument(string value)
        {
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }

        private static void RequireFile(string path, string message)
        {
            if (!File.Exists(path)) throw new FileNotFoundException(message, path);
        }

        private static void TryDelete(string path)
        {
            try { if (File.Exists(path)) File.Delete(path); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }

        private static readonly IntPtr InvalidHandleValue = new IntPtr(-1);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct ProcessEntry32
        {
            public uint Size;
            public uint Usage;
            public uint ProcessId;
            public IntPtr DefaultHeapId;
            public uint ModuleId;
            public uint Threads;
            public uint ParentProcessId;
            public int BasePriority;
            public uint Flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string ExecutableFile;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool Process32First(IntPtr snapshot, ref ProcessEntry32 entry);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool Process32Next(IntPtr snapshot, ref ProcessEntry32 entry);

        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);

        [DllImport("shell32.dll")]
        private static extern int SHGetKnownFolderPath(
            [MarshalAs(UnmanagedType.LPStruct)] Guid folderId,
            uint flags,
            IntPtr token,
            out IntPtr path);
    }

    internal sealed class JobObject : IDisposable
    {
        private IntPtr handle;

        private JobObject(IntPtr handle)
        {
            this.handle = handle;
        }

        public static JobObject TryCreate()
        {
            var handle = CreateJobObject(IntPtr.Zero, null);
            if (handle == IntPtr.Zero) return null;
            var information = new JobObjectExtendedLimitInformation();
            information.BasicLimitInformation.LimitFlags = 0x00002000;
            var length = Marshal.SizeOf(typeof(JobObjectExtendedLimitInformation));
            if (!SetInformationJobObject(handle, 9, ref information, (uint)length))
            {
                CloseHandle(handle);
                return null;
            }
            return new JobObject(handle);
        }

        public bool Assign(Process process)
        {
            return handle != IntPtr.Zero && AssignProcessToJobObject(handle, process.Handle);
        }

        public void Dispose()
        {
            if (handle == IntPtr.Zero) return;
            CloseHandle(handle);
            handle = IntPtr.Zero;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IoCounters
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct BasicLimitInformation
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JobObjectExtendedLimitInformation
        {
            public BasicLimitInformation BasicLimitInformation;
            public IoCounters IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateJobObject(IntPtr securityAttributes, string name);

        [DllImport("kernel32.dll")]
        private static extern bool SetInformationJobObject(
            IntPtr job,
            int informationClass,
            ref JobObjectExtendedLimitInformation information,
            uint informationLength);

        [DllImport("kernel32.dll")]
        private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);
    }
}
