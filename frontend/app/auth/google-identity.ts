/** The parts of Google Identity Services ("Sign in with Google") the login page uses. */
export interface GoogleIdentity {
  initialize(config: { client_id: string; auto_select?: boolean; callback: (r: { credential: string }) => void }): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
  prompt(): void;
  cancel(): void;
}

const SRC = 'https://accounts.google.com/gsi/client';
let loading: Promise<GoogleIdentity> | null = null;

/** Loads Google's script once, only when the login page needs it. */
export function loadGoogleIdentity(): Promise<GoogleIdentity> {
  loading ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SRC;
    s.async = true;
    s.onload = () => {
      const id = (window as unknown as { google?: { accounts?: { id?: GoogleIdentity } } }).google?.accounts?.id;
      if (id) resolve(id); else reject(new Error('Google script loaded without its sign-in API'));
    };
    s.onerror = () => { s.remove(); reject(new Error("Couldn't load Google's sign-in script")); };
    document.head.appendChild(s);
  }).catch(e => { loading = null; throw e; });
  return loading;
}
