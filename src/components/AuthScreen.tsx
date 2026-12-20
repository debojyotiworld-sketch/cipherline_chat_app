import { Lock, Moon, Sun, Mic, FileLock2, Users } from 'lucide-react';

interface AuthScreenProps {
  onSignIn: () => void;
  signingIn: boolean;
  error: string | null;
  dark: boolean;
  onToggleTheme: () => void;
}

export function AuthScreen({ onSignIn, signingIn, error, dark, onToggleTheme }: AuthScreenProps) {
  return (
    <div className="min-h-screen w-full bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col lg:grid lg:grid-cols-12">
      {/* Left auth panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between px-6 py-8 sm:px-12 lg:px-16 min-h-screen">
        <div className="flex items-center justify-between gap-4">
          <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Cipherline
          </span>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors whitespace-nowrap shrink-0"
            aria-label="Toggle color theme"
          >
            {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {dark ? 'Light' : 'Dark'}
          </button>
        </div>

        <div className="max-w-md w-full mx-auto lg:mx-0 py-12">
          <h1
            className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.15] mb-4"
            style={{ textWrap: 'balance' }}
          >
            Private messaging, encrypted before it leaves your device.
          </h1>
          <p className="text-[15px] text-slate-600 dark:text-slate-400 leading-relaxed mb-8">
            Create group channels, share encrypted files, and send voice messages protected with
            ECDH P-256 key agreement and AES-256-GCM encryption directly in your browser.
          </p>

          <button
            type="button"
            onClick={onSignIn}
            disabled={signingIn}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-3 px-6 py-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
              />
            </svg>
            {signingIn ? 'Signing in...' : 'Continue with Google'}
          </button>

          {error && (
            <div className="mt-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="mt-10 pt-8 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div className="flex items-start gap-3">
              <Lock className="w-4 h-4 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Zero-knowledge keys
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Private keys stay in your browser keystore and never touch our servers.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Users className="w-4 h-4 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Group channels
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Shared channel keys wrap securely for every invited member.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <FileLock2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Encrypted files
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Attachments and filenames encrypt client-side before upload.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Mic className="w-4 h-4 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Voice messages
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Record live waveforms and transmit encrypted audio notes in real time.
                </p>
              </div>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-500 font-mono tabular-nums">
          AES-256-GCM · ECDH P-256 · HKDF-SHA256
        </p>
      </div>

      {/* Right editorial visual panel */}
      <div className="hidden lg:block lg:col-span-6 xl:col-span-7 relative bg-[#0F172A] overflow-hidden">
        <img
          src="/src/assets/images/cipherline_auth_art_1797745975075.jpg"
          alt="Frosted smoked glass planes representing layered end-to-end encryption"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/20 to-transparent" />
        <div className="absolute bottom-12 left-12 right-12 max-w-lg text-white">
          <p className="text-sm text-slate-200 leading-relaxed mb-3">
            Every message, filename, and audio waveform is sealed with a fresh 12-byte random IV
            under your channel&apos;s symmetric key. Only channel members holding a wrapped copy can
            read it.
          </p>
          <p className="text-xs text-slate-400 font-mono">
            End-to-end encrypted by default
          </p>
        </div>
      </div>
    </div>
  );
}
