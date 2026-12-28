import {useEffect, useMemo, useRef, useState} from 'react';
import {API_CONFIG, apiFetch} from '../../config/api';
import {useToast} from '../../components/ToastContext';
import type {SubscriberResponse} from '../../types/subscriber';
import type {WrappedPreview, WrappedRequest, WrappedResult} from '../../types/wrapped';
import {Drawer, DrawerSection, Field, Notice, TableSkeleton} from '../../ui/components';
import {useConfirm} from '../../ui/confirmContext';
import {currentMonth, formatMoney} from '../../ui/format';
import {getResponseErrorMessage} from '../../utils/errors';
import {fullName} from '../subscriberNames';
import './WrappedDrawer.css';

interface Props {
    subscribers: SubscriberResponse[];
    initial: SubscriberResponse | null;
    onClose: () => void;
    onChanged: () => Promise<void>;
}

interface Edition {
    report: WrappedRequest;
    preview: WrappedPreview;
}

// Keep the base64 request under the mail upload limit, including for phone photos.
async function readPhoto(file: File): Promise<string> {
    if (file.size > 12 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(file.type)) {
        throw new Error('Choose a PNG or JPEG up to 12 MB.');
    }
    const image = await createImageBitmap(file);
    try {
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Could not prepare the photo.');
        const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--white').trim();
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.9, 0.75, 0.55]) {
            const encoded = canvas.toDataURL('image/jpeg', quality).split(',')[1];
            if (encoded && encoded.length <= 950_000) return encoded;
        }
        throw new Error('Choose a smaller photo.');
    } finally {
        image.close();
    }
}

async function post<T>(url: string, payload: unknown, signal?: AbortSignal): Promise<T> {
    const response = await apiFetch(url, {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload), signal
    });
    if (!response.ok) throw new Error(await getResponseErrorMessage(response, 'Wrapped request failed'));
    return response.json();
}

function unavailable(p: WrappedPreview) {
    if (p.state === 'SENT') return 'Already sent this year’s edition.';
    if (p.state === 'SENDING') return 'Delivery in progress.';
    if (p.credited && !p.giftAmount) return 'Gift already applied. Choose the birthday edition to retry delivery.';
    if (!p.hasActivity && !p.giftAmount) return 'No billed activity for this year.';
    if (p.dryRun) return 'Dry run · Preview only';
    return null;
}

export default function WrappedDrawer({subscribers, initial, onClose, onChanged}: Props) {
    const current = Number(currentMonth().slice(0, 4));
    const [year, setYear] = useState(current);
    const [person, setPerson] = useState(initial?.id ?? subscribers.find(s => !s.archived)?.id ?? subscribers[0].id);
    const [gift, setGift] = useState(false);
    const [message, setMessage] = useState('');
    const photoInput = useRef<HTMLInputElement>(null);
    const [photo, setPhoto] = useState<File>();
    const [confetti, setConfetti] = useState(false);
    const choosePhoto = (file?: File) => {
        setPhoto(file);
        setConfetti(!!file);
    };
    const [group, setGroup] = useState(false);
    const [revision, setRevision] = useState(0);
    const [busy, setBusy] = useState(false);
    const [selection, setSelection] = useState<string[]>([]);
    const [loaded, setLoaded] = useState<{reports: WrappedRequest[]; photo?: File; editions: Edition[]; error?: string}>();
    const {showError, showSuccess} = useToast();
    const confirm = useConfirm();
    const individualId = group ? null : person;
    const reports = useMemo<WrappedRequest[]>(() => {
        if (!individualId) return subscribers.filter(s => !s.archived).map(s => ({subscriberId: s.id, year}));
        return [{subscriberId: individualId, year, birthday: gift ? {message: message.trim(), confetti} : undefined}];
    }, [subscribers, individualId, year, gift, message, confetti]);

    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const editions: Edition[] = [];
                for (const draft of reports) {
                    const report = photo && draft.birthday
                        ? {...draft, birthday: {...draft.birthday, photoBase64: await readPhoto(photo)}}
                        : draft;
                    const preview = await post<WrappedPreview>(API_CONFIG.WRAPPED_PREVIEW_URL, report, controller.signal);
                    editions.push({report, preview});
                }
                if (!controller.signal.aborted) setLoaded({reports, photo, editions});
            } catch (e) {
                if (!controller.signal.aborted) setLoaded({reports, photo, editions: [], error: (e as Error).message});
            }
        }, gift ? 350 : 0);
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, [reports, revision, gift, photo]);

    const ready = loaded?.reports === reports && loaded.photo === photo ? loaded : undefined;
    const editions = ready?.editions ?? [];
    const eligible = editions.filter(e => !unavailable(e.preview));
    const targets = group ? eligible.filter(e => selection.includes(e.report.subscriberId)) : eligible;
    const preview = (editions.find(e => e.report.subscriberId === person) ?? editions[0])?.preview;
    const reset = () => {
        setGift(false);
        setMessage('');
        choosePhoto();
        setSelection([]);
    };
    const reload = () => {
        setLoaded(undefined);
        setRevision(v => v + 1);
        setSelection([]);
    };

    const send = async () => {
        if (!targets.length || busy) return;
        const p = targets[0].preview;
        const applyGift = p.giftAmount !== null && !p.credited;
        const {confirmed} = await confirm({
            title: applyGift ? 'Apply birthday credit and send?' : `Send Wrapped ${year}?`,
            text: <>
                <p>Each person can receive one edition for {year}. {!gift && 'Sending this edition rules out a birthday edition for the same year.'}</p>
                {photo && gift && <p>Includes {photo.name}</p>}
                {applyGift && <p>Record a {formatMoney(p.giftAmount!)} credit note and settle all current invoices, including drafts. The credit stays applied if delivery fails.</p>}
                <div className="wrap-recipients">{targets.map(t => <div key={t.report.subscriberId}>{t.preview.email}</div>)}</div>
            </>,
            confirmLabel: applyGift ? 'Apply gift and send' : `Send to ${targets.length}`,
            tone: applyGift ? 'danger' : 'primary'
        });
        if (!confirmed) return;
        setBusy(true);
        let sent = 0;
        try {
            for (const {report, preview} of targets) {
                const result = await post<WrappedResult>(API_CONFIG.WRAPPED_SEND_URL, {report, previewId: preview.previewId});
                if (!result.sent) throw new Error(`Delivery failed for ${preview.email}.${result.creditNoteId ? ' Gift applied. Retry without crediting again.' : ''}`);
                sent++;
            }
            showSuccess(`Wrapped ${year} sent`, group ? `${sent} recipients` : p.email);
            onClose();
        } catch (e) {
            showError(`${sent} of ${targets.length} deliveries confirmed`, (e as Error).message);
            reload();
        } finally {
            setBusy(false);
            await onChanged();
        }
    };

    return <Drawer open wide flush title="FamSub Wrapped" eyebrow="Email preview" onClose={() => !busy && onClose()}
        footer={<>
            <button className="ui-btn" onClick={onClose} disabled={busy}>Close</button>
            <button className="ui-btn is-primary" onClick={send} disabled={busy || targets.length === 0}>
                {busy ? 'Sending…' : group ? `Review send · ${targets.length}` : 'Review send'}
            </button>
        </>}>
        <DrawerSection>
            <div className="wrap-controls">
                <Field label="Year" htmlFor="wrap-year">
                    <select id="wrap-year" className="ui-select" value={year} disabled={busy}
                        onChange={e => {setYear(Number(e.target.value)); reset();}}>
                        {Array.from({length: current - 1999}, (_, i) => <option key={i}>{current - i}</option>)}
                    </select>
                </Field>
                <Field label="Preview for" htmlFor="wrap-person">
                    <select id="wrap-person" className="ui-select" value={person} disabled={busy}
                        onChange={e => {setPerson(e.target.value); if (!group) reset();}}>
                        {subscribers.filter(s => !group || !s.archived).map(s =>
                            <option key={s.id} value={s.id}>{fullName(s)}</option>)}
                    </select>
                </Field>
            </div>
            {!initial && <label className="ui-checkbox">
                <input type="checkbox" checked={group} disabled={busy || !subscribers.some(s => !s.archived)}
                    onChange={e => {
                        reset();
                        setGroup(e.target.checked);
                        if (e.target.checked) setPerson(subscribers.find(s => !s.archived)!.id);
                    }}/> Prepare group send · active subscribers
            </label>}
            {group ? ready && !ready.error && <>
                <button className="ui-btn is-small" disabled={busy}
                    onClick={() => setSelection(selection.length ? [] : eligible.map(e => e.report.subscriberId))}>
                    {selection.length ? 'Clear selection' : `Select eligible · ${eligible.length}`}
                </button>
                <div className="wrap-recipients">{editions.map(({report, preview: p}) =>
                    <label key={report.subscriberId} className="ui-checkbox">
                        <input type="checkbox" disabled={busy || !!unavailable(p)} checked={selection.includes(report.subscriberId)}
                            onChange={e => setSelection(e.target.checked ? [...selection, report.subscriberId] : selection.filter(id => id !== report.subscriberId))}/>
                        {p.email} {unavailable(p)}
                    </label>)}</div>
            </> : <>
                <label className="ui-checkbox">
                    <input type="checkbox" disabled={busy || (!gift && !preview?.canGift)} checked={gift}
                        onChange={e => {setGift(e.target.checked); choosePhoto();}}/> Birthday gift · cover the full balance
                </label>
                {gift && <>
                    <Field label="Personal message" htmlFor="wrap-message" optional>
                        <textarea id="wrap-message" className="ui-textarea" value={message} maxLength={1500}
                            onChange={e => setMessage(e.target.value)} disabled={busy}/>
                    </Field>
                    <Field label="Birthday photo" htmlFor="wrap-photo" optional hint="PNG or JPEG up to 12 MB. Only included in this email.">
                        <input ref={photoInput} id="wrap-photo" type="file" className="ui-input" accept="image/png,image/jpeg"
                            disabled={busy} onChange={e => choosePhoto(e.target.files?.[0])}/>
                    </Field>
                    {photo && <label className="ui-checkbox">
                        <input type="checkbox" checked={confetti} disabled={busy}
                            onChange={e => setConfetti(e.target.checked)}/> Animate confetti over the photo
                    </label>}
                    {photo && <button type="button" className="ui-link-btn" disabled={busy} onClick={() => {
                        if (photoInput.current) photoInput.current.value = '';
                        choosePhoto();
                    }}>Remove photo</button>}
                    {preview?.giftAmount != null && <Notice tone="clay">{formatMoney(preview.giftAmount)}
                        {preview.credited ? ' already credited. Retrying only sends the email.' : ' across all years. Previewing changes nothing.'}</Notice>}
                </>}
            </>}
            {ready?.error && <Notice tone="red">{ready.error} <button className="ui-btn is-small" onClick={reload}>Retry</button></Notice>}
            {!ready && <TableSkeleton rows={3}/>}
            {preview && <>
                {unavailable(preview) && <Notice>{unavailable(preview)}</Notice>}
                <div className="wrap-inbox">
                    <div>To {preview.email}</div>
                    <strong>{preview.subject}</strong>
                    <div>{preview.preheader}</div>
                </div>
            </>}
        </DrawerSection>
        {preview && <iframe className="wrap-preview" title="Wrapped email" sandbox="" srcDoc={preview.html}/>}
    </Drawer>;
}
