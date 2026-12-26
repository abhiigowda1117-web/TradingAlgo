import { useState } from 'react';
import { api } from '../lib/api';
import type { AlertsView } from '../lib/types';
import { useApi } from '../lib/useApi';
import { Badge, Card, ErrorBox, Loading } from './ui';

/** Settings page: phone alerts through the owner's own Telegram bot, plus pop-ups in this browser. */
export function PhoneAlerts() {
  const { data: v, error, reload } = useApi<AlertsView>('/api/alerts');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [perm, setPerm] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));

  async function run(path: string, body: unknown, done: string) {
    setBusy(true);
    setMsg(null);
    try {
      await api(path, { method: 'POST', body });
      setMsg({ ok: true, text: done });
      setToken('');
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      void reload();
    }
  }

  const t = v?.telegram;
  return (
    <Card title="Phone alerts">
      {error && <ErrorBox message={error} />}
      {!v ? (
        <Loading />
      ) : (
        <div className="space-y-4 text-sm">
          <div>
            <div className="mb-1 flex items-center gap-2 font-semibold">
              Telegram {t?.connected ? <Badge color="green">Connected{t.botName ? ` · @${t.botName}` : ''}</Badge> : t?.configured ? <Badge color="amber">Bot saved, not connected</Badge> : <Badge color="gray">Off</Badge>}
            </div>
            <p className="text-xs text-slate-400">A message on your phone for every paper buy, sell, short, target and stop-loss, and the daily summary. Free; uses your own Telegram bot.</p>
          </div>
          {!t?.configured && (
            <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-300">
              <li>Open Telegram on your phone, search for <b>@BotFather</b> and press Start.</li>
              <li>Send <b>/newbot</b>, then choose a name and a username ending in "bot" (e.g. AbhiAlgoTradeBot).</li>
              <li>BotFather replies with a <b>token</b> like <code>1234567890:AAH…</code>. Copy it, paste it below and press <b>Save bot</b>.</li>
            </ol>
          )}
          {!t?.configured && (
            <div className="flex flex-wrap gap-2">
              <input className="input max-w-md flex-1" type="password" autoComplete="off" placeholder="Paste the bot token from @BotFather" value={token} onChange={(e) => setToken(e.target.value)} />
              <button type="button" className="btn" disabled={busy || token.trim().length < 20} onClick={() => void run('/api/control/alerts/telegram', { token: token.trim() }, 'Bot saved. Now open it in Telegram, press Start, then press Connect.')}>
                Save bot
              </button>
            </div>
          )}
          {t?.configured && !t.connected && (
            <div className="space-y-2">
              <p className="text-xs text-slate-300">
                Open your bot{t.botName ? <> <b>@{t.botName}</b></> : ''} in Telegram (search its username), press <b>Start</b>, then press <b>Connect</b> here.
              </p>
              <button type="button" className="btn" disabled={busy} onClick={() => void run('/api/control/alerts/connect', {}, 'Connected! Check Telegram: a confirmation message was sent.')}>Connect</button>
            </div>
          )}
          {t?.configured && (
            <div className="flex flex-wrap gap-2">
              {t.connected && <button type="button" className="btn-ghost" disabled={busy} onClick={() => void run('/api/control/alerts/test', {}, 'Test message sent. Check Telegram.')}>Send test alert</button>}
              <button type="button" className="btn-ghost text-down" disabled={busy} onClick={() => window.confirm('Switch off Telegram alerts and forget the bot?') && void run('/api/control/alerts/off', {}, 'Telegram alerts switched off.')}>Switch off</button>
            </div>
          )}
          {msg && <p className={`text-sm ${msg.ok ? 'text-accent' : 'text-down'}`}>{msg.text}</p>}
          <div className="border-t border-ink-800 pt-3">
            <div className="mb-1 font-semibold">Pop-ups in this browser</div>
            <p className="mb-2 text-xs text-slate-400">While AlgoTrade is open, every trade also pops up on screen. Allow notifications to see them even when the tab is in the background.</p>
            {perm === 'granted' ? (
              <Badge color="green">Allowed on this device</Badge>
            ) : perm === 'unsupported' ? (
              <span className="text-xs text-slate-500">This browser does not support notifications; on-screen pop-ups still work.</span>
            ) : (
              <button type="button" className="btn-ghost" onClick={() => void Notification.requestPermission().then(setPerm)}>Allow notifications</button>
            )}
          </div>
          <p className="text-xs text-slate-500">The bot token is kept only on your computer (data/alerts.json) and is never shown on the website.</p>
        </div>
      )}
    </Card>
  );
}
