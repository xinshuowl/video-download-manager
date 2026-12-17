import { Toggle } from './ui/Toggle';

interface WechatModeProps {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint: string;
  disabled?: boolean;
}

export function WechatMode({ id, checked, onChange, hint, disabled }: WechatModeProps) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="block cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-200">
          微信兼容模式
        </label>
        <p id={`${id}-hint`} className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">{hint}</p>
      </div>
      <Toggle id={id} describedBy={`${id}-hint`} checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );
}
