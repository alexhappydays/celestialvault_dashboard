import { useEffect, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Send } from 'lucide-react';
import { useApp } from '@/lib/store';
import { PLATFORM_IDS, type Platform } from '@/lib/api';
import { CALM } from '@/lib/utils';
import { Field, Row } from '@/components/ui/field';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';

function Section({ i, title, sub, children }: { i: number; title: string; sub: string; children: ReactNode }) {
  return (
    <motion.section aria-label={title} className="glass grid content-start gap-[18px] px-[22px] py-5" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: CALM, delay: 0.05 + i * 0.07 }}>
      <header><h2 className="text-[17px] font-semibold tracking-[-0.01em]">{title}</h2><p className="faint mt-0.5 text-[13px]">{sub}</p></header>
      {children}
    </motion.section>
  );
}

function Postage({ p }: { p: Platform }) {
  const { app, call, reload, toast } = useApp();
  const saved = app!.settings.postage?.[p] ?? '';
  const [v, setV] = useState(saved);
  useEffect(() => { setV(saved); }, [saved]);
  return (
    <label className="grid gap-1.5">
      <span className="muted inline-flex items-center gap-1.5 text-[12.5px] font-semibold"><i className="h-2 w-2 rounded-full" style={{ background: app!.platforms[p].color }} />{app!.platforms[p].label}</span>
      <span className="relative">
        <span className="faint pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px]">£</span>
        <input className="input pl-6 text-right" inputMode="decimal" placeholder="0.00" value={v} onChange={(e) => setV(e.target.value)}
          onBlur={() => { if (v !== saved) call('settings:set', { postage: { [p]: v } }).then(reload).then(() => toast(`${app!.platforms[p].label} postage saved`)).catch(() => setV(saved)); }} />
      </span>
    </label>
  );
}

export function SettingsView() {
  const { app, theme, setTheme, call, reload, toast } = useApp();
  const a = app?.settings.alerts;
  const [chat, setChat] = useState(a?.telegram.chatId ?? '');
  const [tg, setTg] = useState(''), [hook, setHook] = useState('');
  useEffect(() => { setChat(a?.telegram.chatId ?? ''); }, [a?.telegram.chatId]);
  if (!app || !a) return null;
  const setAlert = (patch: object) => call('settings:set', { alerts: patch }).then(reload).catch(() => {});
  return (
    <div className="grid grid-cols-2 items-start gap-4 max-[1180px]:grid-cols-1">
      <Section i={0} title="Appearance" sub="Applies straight away.">
        <Row title="Theme" desc="Dark is easier on the eyes in the evening."><Segmented<'dark' | 'light'> label="Theme" items={[{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }]} value={theme} onChange={setTheme} /></Row>
      </Section>
      <Section i={1} title="Your postage per order" sub="What sending one order costs you, taken off profit. Leave blank if the buyer's postage covers it.">
        <div className="grid grid-cols-4 gap-3 max-[700px]:grid-cols-2">{PLATFORM_IDS.map((p) => <Postage key={p} p={p} />)}</div>
      </Section>
      <Section i={2} title="Alerts" sub="Sent once per change, within a minute of it happening.">
        <div className="grid gap-4">
          <Row title="Desktop notification" desc="A Windows notification, even when the window is closed to the tray."><Switch label="Desktop notification" on={a.desktop !== false} onChange={(v) => setAlert({ desktop: v })} /></Row>
          <Row title="Sound" desc="A rising chime for a sale, a softer falling one for a refund."><Switch label="Sound" on={a.sound !== false} onChange={(v) => setAlert({ sound: v })} /></Row>
          <Row title="Refunds, returns and cancellations" desc="Alert for these too, on this PC and your phone. They always appear in Live activity and update every figure."><Switch label="Refund alerts" on={a.refunds !== false} onChange={(v) => setAlert({ refunds: v })} /></Row>
          <div className="grid gap-3 border-t border-[var(--line)] pt-4">
            <Row title="Telegram" desc="Message @BotFather to make a bot, paste its token, then send your bot a message and paste your chat id (from @userinfobot)."><Switch label="Telegram alerts" on={a.telegram.enabled} onChange={(v) => setAlert({ telegram: { enabled: v } })} /></Row>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Bot token"><input className="input" type="password" autoComplete="off" placeholder={app.secrets.telegramBotToken ? 'saved (type to replace)' : '123456:ABC…'} value={tg} onChange={(e) => setTg(e.target.value)} onBlur={() => { if (tg) call('secret:set', { name: 'telegramBotToken', value: tg }).then(() => { setTg(''); toast('Telegram token saved'); return reload(); }).catch(() => {}); }} /></Field>
              <Field label="Chat id"><input className="input" inputMode="numeric" value={chat} onChange={(e) => setChat(e.target.value)} onBlur={() => { if (chat !== a.telegram.chatId) setAlert({ telegram: { chatId: chat } }).then(() => toast('Chat id saved')); }} /></Field>
            </div>
          </div>
          <div className="grid gap-3 border-t border-[var(--line)] pt-4">
            <Row title="Discord" desc="Server settings › Integrations › Webhooks › New webhook, then copy its URL."><Switch label="Discord alerts" on={a.discord.enabled} onChange={(v) => setAlert({ discord: { enabled: v } })} /></Row>
            <Field label="Webhook URL"><input className="input" type="password" autoComplete="off" placeholder={app.secrets.discordWebhook ? 'saved (paste to replace)' : 'https://discord.com/api/webhooks/…'} value={hook} onChange={(e) => setHook(e.target.value)} onBlur={() => { if (hook) call('secret:set', { name: 'discordWebhook', value: hook }).then(() => { setHook(''); toast('Discord webhook saved'); return reload(); }).catch(() => {}); }} /></Field>
          </div>
          <div><button type="button" className="btn" onClick={() => call('alerts:test').then(() => toast('Test alert sent')).catch(() => {})}><Send size={14} aria-hidden="true" />Send a test alert</button></div>
        </div>
      </Section>
      <Section i={3} title="This PC" sub="Everything stays on your computer.">
        <div className="grid gap-2 text-[13px]">
          <p className="muted">Keys and tokens are encrypted with Windows' own key store and never shown again. The app only reads from your shops.</p>
          <p className="faint">Data folder: <span className="font-mono text-[12px]">{app.dataDir}</span></p>
          <p className="faint">Version {app.version}</p>
        </div>
      </Section>
    </div>
  );
}
