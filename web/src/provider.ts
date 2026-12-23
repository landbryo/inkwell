import { post } from './api.ts';

export const CALLBACK_PATH = '/sign-in/callback';

/** Leaves for the sign-in provider, which sends the browser back to the callback page. */
export async function goToProvider() {
  const { url } = await post<{ url: string }>('/session/provider/start');
  location.assign(url);
}

/** Keeps an invite code while the browser is away at the provider. */
export const savedInvite = {
  get: () => sessionStorage.getItem('invite') ?? '',
  set: (code: string) => sessionStorage.setItem('invite', code),
};
