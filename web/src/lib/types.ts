export * from '../../../server/src/shared/types';
export type {
  InstagramBrowserLoginStartResponse as InstagramLoginSession,
  InstagramBrowserLoginStatusResponse as InstagramLoginResult,
  DouyinQrLoginStartResponse as DouyinQrLoginSession,
  DouyinQrLoginStatusResponse as DouyinQrLoginResult,
  BilibiliQrLoginStartResponse as BilibiliQrAuthSession,
  BilibiliQrLoginPollResponse as BilibiliQrAuthResult,
} from '../../../server/src/shared/types';

export type InstagramLoginState = 'waiting' | 'authenticated' | 'expired' | 'cancelled' | 'failed';
export type BilibiliQrAuthState = 'pending' | 'scanned' | 'expired' | 'confirmed';
