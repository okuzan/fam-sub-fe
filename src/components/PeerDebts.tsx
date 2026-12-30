import {type FormEvent, useCallback, useEffect, useMemo, useState} from 'react';
import {API_CONFIG, apiFetch} from '../config/api';
import {getResponseErrorMessage} from '../utils/errors';
import {Drawer, DrawerSection, Field, Notice, Segmented, Tag, type Tone} from '../ui/components';
import {formatInstantDate, formatMoney, formatWhen} from '../ui/format';
import {useConfirm} from '../ui/confirmContext';
import {useToast} from './ToastContext';
import type {
    PeerConnectionRequest,
    PeerConnectionResponse,
    PeerInvoiceCreateRequest,
    PeerInvoiceDeclineRequest,
    PeerInvoiceResponse,
    PeerInvoiceStatus,
    PeerOverviewResponse
} from '../types/peer';
import './PeerDebts.css';

type InvoiceFilter = 'open' | 'closed';

interface InvoiceForm {
    debtorSubscriberId: string;
    amount: string;
    description: string;
    paymentDetails: string;
}

const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;
const MAX_TEXT_LENGTH = 500;

const STATUS: Record<PeerInvoiceStatus, { label: string; tone: Tone }> = {
    OPEN: {label: 'Open', tone: 'clay'},
    PAID: {label: 'Paid', tone: 'green'},
    DECLINED: {label: 'Declined', tone: 'grey'},
    CANCELLED: {label: 'Cancelled', tone: 'grey'},
};

const JSON_HEADERS = {'Content-Type': 'application/json'};

/**
 * The cabinet's Friends tab: debts subscribers track between themselves.
 * Two people connect by email, then either can invoice the other. The money
 * moves between them directly, and the one who is owed marks it paid.
 */
export default function PeerDebts() {
    const {showSuccess, showError} = useToast();
    const confirm = useConfirm();
    const [overview, setOverview] = useState<PeerOverviewResponse | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [filter, setFilter] = useState<InvoiceFilter>('open');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [form, setForm] = useState<InvoiceForm | null>(null);
    const [formError, setFormError] = useState<string | null>(null);
    const [friendEmail, setFriendEmail] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            const response = await apiFetch(API_CONFIG.SUBSCRIBER_PEERS_URL);
            if (!response.ok) {
                setLoadError(await getResponseErrorMessage(response, 'Could not load your friends'));
                return;
            }
            setOverview(await response.json());
            setLoadError(null);
        } catch (err) {
            console.error('Failed to load peer debts:', err);
            setLoadError('Could not load your friends');
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    /** Runs one change, toasts the outcome and reloads. Resolves to whether it worked. */
    const run = async (request: () => Promise<Response>, failure: string, success: string, detail?: string) => {
        setBusy(true);
        try {
            const response = await request();
            if (!response.ok) {
                showError(failure, await getResponseErrorMessage(response, 'The server refused it.'));
                return false;
            }
            showSuccess(success, detail);
            await load();
            return true;
        } catch {
            showError(failure, 'Could not reach the server.');
            return false;
        } finally {
            setBusy(false);
        }
    };

    const post = (url: string, body?: unknown) => apiFetch(url, {
        method: 'POST',
        ...(body === undefined ? {} : {headers: JSON_HEADERS, body: JSON.stringify(body)})
    });

    const connectionsUrl = `${API_CONFIG.SUBSCRIBER_PEERS_URL}/connections`;
    const invoicesUrl = `${API_CONFIG.SUBSCRIBER_PEERS_URL}/invoices`;

    const connections = useMemo(() => overview?.connections ?? [], [overview]);
    const invoices = useMemo(() => overview?.invoices ?? [], [overview]);
    const friends = connections.filter((connection) => connection.status === 'ACCEPTED');
    const incoming = connections.filter((c) => c.status === 'PENDING' && c.direction === 'INCOMING');
    const waiting = connections.filter((c) => c.status === 'PENDING' && c.direction === 'OUTGOING');
    const openInvoices = invoices.filter((invoice) => invoice.status === 'OPEN');
    const closedInvoices = invoices.filter((invoice) => invoice.status !== 'OPEN');
    const shownInvoices = filter === 'open' ? openInvoices : closedInvoices;
    const selected = invoices.find((invoice) => invoice.id === selectedId) ?? null;

    // The payment details they used last time are almost always the ones they want again.
    const lastPaymentDetails = invoices.find((i) => i.role === 'CREDITOR' && i.paymentDetails)?.paymentDetails ?? '';

    const openForm = (debtorSubscriberId = friends[0]?.peerSubscriberId ?? '') => {
        setFormError(null);
        setForm({debtorSubscriberId, amount: '', description: '', paymentDetails: lastPaymentDetails});
    };

    const sendRequest = async (event: FormEvent) => {
        event.preventDefault();
        const email = friendEmail.trim();
        if (!email.includes('@')) {
            showError('Enter your friend’s email', 'The one they sign in to FamSub with.');
            return;
        }
        const body: PeerConnectionRequest = {email};
        const sent = await run(
            () => post(connectionsUrl, body),
            'Could not send the request',
            'Request sent',
            `If ${email} is on FamSub, they get an email and can accept.`
        );
        if (sent) setFriendEmail('');
    };

    const accept = (connection: PeerConnectionResponse) => run(
        () => post(`${connectionsUrl}/${connection.id}/accept`),
        'Could not accept the request',
        `You and ${connection.peerName} are connected`,
        'Either of you can now invoice the other.'
    );

    const changeAccess = async (friend: PeerConnectionResponse, stepDown = false) => {
        const grant = !stepDown && !friend.canPayForMe;
        const who = friend.peerName;
        const {confirmed} = await confirm({
            title: grant ? `Let ${who} pay for you?`
                : stepDown ? `Stop paying for ${who}?` : `Stop sharing with ${who}?`,
            text: grant
                ? 'They’ll see your current and future FamSub amount due and payment details. You can stop sharing at any time.'
                : 'This removes cabinet payment access. Your friendship and any public links you shared stay active.',
            confirmLabel: grant ? 'Allow payment' : stepDown ? 'Stop paying' : 'Stop sharing',
            tone: grant ? 'primary' : 'danger'
        });
        if (!confirmed) return;
        const url = stepDown ? API_CONFIG.FRIEND_PAYMENT_URL(friend.id) : API_CONFIG.FRIEND_PAYMENT_ACCESS_URL(friend.id);
        await run(
            () => apiFetch(url, {method: grant ? 'POST' : 'DELETE'}),
            'Could not update payment access',
            grant ? `${who} can now pay for you` : 'Payment access removed'
        );
    };

    const removeConnection = async (connection: PeerConnectionResponse) => {
        const who = connection.peerName ?? connection.peerEmail;
        const copy = connection.status === 'ACCEPTED'
            ? {
                title: `Remove ${who} from your friends?`,
                text: 'Payment access ends and neither of you can send new invoices. Invoices already between you stay as they are.',
                confirmLabel: 'Remove friend',
                done: `${who} removed`
            }
            : connection.direction === 'INCOMING'
                ? {
                    title: `Decline ${who}’s request?`,
                    text: 'They aren’t told. To connect later, send them a request yourself.',
                    confirmLabel: 'Decline request',
                    done: 'Request declined'
                }
                : {
                    title: `Cancel your request to ${who}?`,
                    text: 'You can send it again later.',
                    confirmLabel: 'Cancel request',
                    done: 'Request cancelled'
                };
        const {confirmed} = await confirm({title: copy.title, text: copy.text, confirmLabel: copy.confirmLabel, tone: 'danger'});
        if (!confirmed) return;
        await run(
            () => apiFetch(`${connectionsUrl}/${connection.id}`, {method: 'DELETE'}),
            'Could not do that',
            copy.done
        );
    };

    const submitInvoice = async (event: FormEvent) => {
        event.preventDefault();
        if (!form) return;
        const amountText = form.amount.trim().replace(',', '.');
        const friend = friends.find((f) => f.peerSubscriberId === form.debtorSubscriberId);
        if (!friend) {
            setFormError('Choose who owes you.');
            return;
        }
        if (!AMOUNT_PATTERN.test(amountText) || Number(amountText) <= 0) {
            setFormError('Enter the amount, like 250 or 99.50.');
            return;
        }
        if (!form.description.trim()) {
            setFormError('Say what it is for, so they recognise it.');
            return;
        }
        setFormError(null);
        setBusy(true);
        try {
            const body: PeerInvoiceCreateRequest = {
                debtorSubscriberId: form.debtorSubscriberId,
                amount: Number(amountText),
                description: form.description.trim(),
                paymentDetails: form.paymentDetails.trim() || null
            };
            const response = await post(invoicesUrl, body);
            if (!response.ok) {
                setFormError(await getResponseErrorMessage(response, 'Could not send the invoice.'));
                return;
            }
            const created = await response.json() as PeerInvoiceResponse;
            showSuccess(
                `Invoice for ${formatMoney(created.amount)} sent to ${created.peerName}`,
                'They got an email. Mark it paid here once the money arrives.'
            );
            setForm(null);
            setFilter('open');
            await load();
        } catch {
            setFormError('Could not reach the server.');
        } finally {
            setBusy(false);
        }
    };

    const markPaid = (invoice: PeerInvoiceResponse) => run(
        () => post(`${invoicesUrl}/${invoice.id}/mark-paid`),
        'Could not mark it paid',
        `Marked paid: ${formatMoney(invoice.amount)} from ${invoice.peerName}`,
        `${invoice.peerName} is told by email.`
    );

    const reportPaid = (invoice: PeerInvoiceResponse) => run(
        () => post(`${invoicesUrl}/${invoice.id}/report-paid`),
        'Could not tell them',
        `${invoice.peerName} is told you paid`,
        'It stays open until they confirm the money arrived.'
    );

    const reopen = async (invoice: PeerInvoiceResponse) => {
        const {confirmed} = await confirm({
            title: `Reopen this ${formatMoney(invoice.amount)} invoice?`,
            text: `It goes back to open and ${invoice.peerName} is told by email.`,
            confirmLabel: 'Reopen invoice',
            tone: 'dark'
        });
        if (!confirmed) return;
        await run(() => post(`${invoicesUrl}/${invoice.id}/reopen`), 'Could not reopen it', 'Invoice reopened');
    };

    const cancel = async (invoice: PeerInvoiceResponse) => {
        const {confirmed} = await confirm({
            title: `Cancel this ${formatMoney(invoice.amount)} invoice?`,
            text: `${invoice.peerName} is told not to pay it. This can’t be undone; send a new invoice if you change your mind.`,
            confirmLabel: 'Cancel invoice',
            tone: 'danger'
        });
        if (!confirmed) return;
        await run(() => post(`${invoicesUrl}/${invoice.id}/cancel`), 'Could not cancel it', 'Invoice cancelled');
    };

    const decline = async (invoice: PeerInvoiceResponse) => {
        const {confirmed, reason} = await confirm({
            title: `Decline ${invoice.peerName}’s ${formatMoney(invoice.amount)} invoice?`,
            text: `It is closed and ${invoice.peerName} is told by email. This can’t be undone.`,
            confirmLabel: 'Decline invoice',
            tone: 'danger',
            reason: {label: 'Why, for them to read', placeholder: 'I already paid you in cash'}
        });
        if (!confirmed) return;
        const body: PeerInvoiceDeclineRequest = {reason: reason.trim().slice(0, MAX_TEXT_LENGTH) || null};
        await run(() => post(`${invoicesUrl}/${invoice.id}/decline`, body), 'Could not decline it', 'Invoice declined');
    };

    if (!overview) {
        return loadError ? (
            <>
                <Notice tone="red">{loadError}</Notice>
                <div>
                    <button type="button" className="ui-btn" onClick={() => void load()}>Try again</button>
                </div>
            </>
        ) : (
            <section className="ui-card" aria-busy="true">
                <p className="cab-card-empty peer-loading">Loading…</p>
            </section>
        );
    }

    const invoiceMeta = (invoice: PeerInvoiceResponse) => {
        const who = invoice.role === 'CREDITOR' ? `You invoiced ${invoice.peerName}` : `From ${invoice.peerName}`;
        const said = invoice.status === 'OPEN' && invoice.debtorReportedPaidAt
            ? invoice.role === 'CREDITOR' ? ' · they say they paid' : ' · you said you paid'
            : '';
        return `${who} · ${formatInstantDate(invoice.createdAt)}${said}`;
    };

    return (
        <>
            {loadError && <Notice tone="red">{loadError}</Notice>}

            <div className="cab-grid">
                <section className="ui-card">
                    <div className="cab-card-head">
                        <h2 className="ui-section-title">Between you and friends</h2>
                        <button
                            type="button"
                            className="ui-btn is-small is-primary"
                            onClick={() => openForm()}
                            disabled={friends.length === 0}
                            title={friends.length === 0 ? 'Connect with a friend first' : undefined}
                        >
                            New invoice
                        </button>
                    </div>

                    <div className="peer-totals">
                        <div className="peer-total">
                            <span className="ui-label">Friends owe you</span>
                            <span className="peer-total-amount ui-money">{formatMoney(overview.totalOwedToMe)}</span>
                        </div>
                        <div className="peer-total">
                            <span className="ui-label">You owe friends</span>
                            <span className="peer-total-amount ui-money">{formatMoney(overview.totalIOwe)}</span>
                        </div>
                    </div>

                    <div className="peer-filter">
                        <Segmented<InvoiceFilter>
                            ariaLabel="Which invoices"
                            value={filter}
                            onChange={setFilter}
                            options={[
                                {value: 'open', label: 'Open', count: openInvoices.length},
                                {value: 'closed', label: 'Closed', count: closedInvoices.length},
                            ]}
                        />
                    </div>

                    {shownInvoices.length > 0 ? shownInvoices.map((invoice) => (
                        <button
                            key={invoice.id}
                            type="button"
                            className="cab-row cab-invoice-row"
                            onClick={() => setSelectedId(invoice.id)}
                        >
                            <span className="cab-row-text">
                                <span className="cab-row-title">{invoice.description}</span>
                                <span className="cab-row-meta">{invoiceMeta(invoice)}</span>
                            </span>
                            <Tag tone={STATUS[invoice.status].tone}>{STATUS[invoice.status].label}</Tag>
                            <span className="cab-row-link">Details</span>
                            <span className={`cab-row-amount ui-money ${invoice.role === 'CREDITOR' ? 'is-green' : ''}`}>
                                {formatMoney(invoice.amount)}
                            </span>
                        </button>
                    )) : (
                        <p className="cab-card-empty">
                            {filter === 'closed'
                                ? 'Nothing here yet. Paid, declined and cancelled invoices are kept here.'
                                : friends.length === 0
                                    ? 'Connect with a friend first, then either of you can send the other an invoice.'
                                    : 'Nothing open between you and your friends.'}
                        </p>
                    )}

                    <div className="cab-card-foot">
                        FamSub only keeps track here. Friends pay each other directly, and whoever is owed marks
                        the invoice paid. It is separate from your subscription invoices and balance.
                    </div>
                </section>

                <section className="ui-card">
                    <div className="cab-card-head"><h2 className="ui-section-title">Friends</h2></div>

                    {incoming.map((connection) => (
                        <div key={connection.id} className="cab-row peer-friend-row">
                            <span className="cab-row-text">
                                <span className="cab-row-title">{connection.peerName} wants to connect</span>
                                <span className="cab-row-meta">{connection.peerEmail}</span>
                            </span>
                            <span className="peer-row-actions">
                                <button type="button" className="ui-btn is-small is-primary"
                                        onClick={() => void accept(connection)} disabled={busy}>
                                    Accept
                                </button>
                                <button type="button" className="ui-link-btn is-muted"
                                        onClick={() => void removeConnection(connection)} disabled={busy}>
                                    Decline
                                </button>
                            </span>
                        </div>
                    ))}

                    {friends.map((connection) => (
                        <div key={connection.id} className="cab-row peer-friend-row">
                            <span className="cab-row-text">
                                <span className="cab-row-title">{connection.peerName}</span>
                                <span className="cab-row-meta">{connection.peerEmail}</span>
                            </span>
                            <span className="peer-row-actions">
                                <button type="button" className="ui-link-btn is-green"
                                        onClick={() => openForm(connection.peerSubscriberId ?? '')} disabled={busy}>
                                    Invoice
                                </button>
                                <button type="button" className="ui-link-btn is-muted"
                                        onClick={() => void removeConnection(connection)} disabled={busy}>
                                    Remove
                                </button>
                            </span>
                            {connection.canPayForMe != null && (
                                <div className="peer-access">
                                    <button type="button" className="ui-link-btn is-green" disabled={busy}
                                            onClick={() => void changeAccess(connection)}>
                                        {connection.canPayForMe ? 'Stop sharing my bill' : 'Let them pay for me'}
                                    </button>
                                    {connection.canPayForPeer && <>
                                        <a className="ui-link-btn is-green" href={`/subscriber/pay/${connection.id}`}>
                                            Pay for {connection.peerName}
                                        </a>
                                        <button type="button" className="ui-link-btn is-muted" disabled={busy}
                                                onClick={() => void changeAccess(connection, true)}>
                                            Stop paying
                                        </button>
                                    </>}
                                </div>
                            )}
                        </div>
                    ))}

                    {waiting.map((connection) => (
                        <div key={connection.id} className="cab-row peer-friend-row">
                            <span className="cab-row-text">
                                <span className="cab-row-title is-light">{connection.peerEmail}</span>
                                <span className="cab-row-meta">
                                    Asked {formatWhen(connection.createdAt)} · waiting for them to accept
                                </span>
                            </span>
                            <span className="peer-row-actions">
                                <button type="button" className="ui-link-btn is-muted"
                                        onClick={() => void removeConnection(connection)} disabled={busy}>
                                    Cancel
                                </button>
                            </span>
                        </div>
                    ))}

                    {connections.length === 0 && (
                        <p className="cab-card-empty">
                            No friends yet. Ask someone by the email they use for FamSub.
                        </p>
                    )}

                    <form className="peer-add" onSubmit={sendRequest} noValidate>
                        <Field label="Add a friend" htmlFor="peer-friend-email"
                               hint="They get an email and have to accept before either of you can invoice the other.">
                            <div className="peer-add-row">
                                <input
                                    id="peer-friend-email"
                                    className="ui-input"
                                    type="email"
                                    inputMode="email"
                                    autoComplete="off"
                                    placeholder="friend@gmail.com"
                                    value={friendEmail}
                                    onChange={(event) => setFriendEmail(event.target.value)}
                                />
                                <button type="submit" className="ui-btn" disabled={busy || !friendEmail.trim()}>
                                    Send request
                                </button>
                            </div>
                        </Field>
                    </form>
                </section>
            </div>

            <Drawer
                open={Boolean(form)}
                eyebrow="Between friends"
                title="New invoice"
                onClose={() => setForm(null)}
                footer={
                    <>
                        <button type="button" className="ui-btn" onClick={() => setForm(null)} disabled={busy}>
                            Cancel
                        </button>
                        <button type="submit" form="peer-invoice-form" className="ui-btn is-primary" disabled={busy}>
                            {busy ? 'Sending…' : 'Send invoice'}
                        </button>
                    </>
                }
            >
                {form && (
                    <form id="peer-invoice-form" className="peer-form" onSubmit={submitInvoice} noValidate>
                        {formError && <Notice tone="red">{formError}</Notice>}
                        <Field label="Who owes you" htmlFor="peer-invoice-debtor">
                            <select
                                id="peer-invoice-debtor"
                                className="ui-select"
                                value={form.debtorSubscriberId}
                                onChange={(event) => setForm({...form, debtorSubscriberId: event.target.value})}
                            >
                                {friends.map((friend) => (
                                    <option key={friend.id} value={friend.peerSubscriberId ?? ''}>
                                        {friend.peerName} · {friend.peerEmail}
                                    </option>
                                ))}
                            </select>
                        </Field>
                        <Field label="Amount, ₴" htmlFor="peer-invoice-amount">
                            <input
                                id="peer-invoice-amount"
                                className="ui-input is-money"
                                inputMode="decimal"
                                placeholder="250.00"
                                value={form.amount}
                                onChange={(event) => setForm({...form, amount: event.target.value})}
                            />
                        </Field>
                        <Field label="What for" htmlFor="peer-invoice-description" hint="Shown to them in the email.">
                            <textarea
                                id="peer-invoice-description"
                                className="ui-textarea"
                                rows={2}
                                maxLength={MAX_TEXT_LENGTH}
                                placeholder="Your half of the concert tickets"
                                value={form.description}
                                onChange={(event) => setForm({...form, description: event.target.value})}
                            />
                        </Field>
                        <Field label="How to pay you" optional htmlFor="peer-invoice-payment"
                               hint="A card number, an IBAN, or “cash on Friday”. They pay you directly, not FamSub.">
                            <textarea
                                id="peer-invoice-payment"
                                className="ui-textarea"
                                rows={2}
                                maxLength={MAX_TEXT_LENGTH}
                                placeholder="Mono card 4441 …"
                                value={form.paymentDetails}
                                onChange={(event) => setForm({...form, paymentDetails: event.target.value})}
                            />
                        </Field>
                    </form>
                )}
            </Drawer>

            <Drawer
                open={Boolean(selected)}
                eyebrow={selected?.role === 'CREDITOR' ? `You invoiced ${selected.peerName}` : `Invoice from ${selected?.peerName}`}
                title={selected?.description ?? ''}
                onClose={() => setSelectedId(null)}
                flush
            >
                {selected && (
                    <>
                        <DrawerSection>
                            <div className="cab-detail-head">
                                <span className="cab-detail-amount ui-money">{formatMoney(selected.amount)}</span>
                                <Tag tone={STATUS[selected.status].tone}>{STATUS[selected.status].label}</Tag>
                            </div>
                            <dl className="cab-detail-list">
                                <dt>{selected.role === 'CREDITOR' ? 'Owes you' : 'You owe'}</dt>
                                <dd>{selected.peerName}</dd>
                                <dt>Sent</dt>
                                <dd>{formatWhen(selected.createdAt)}</dd>
                                {selected.status !== 'OPEN' && (
                                    <>
                                        <dt>{STATUS[selected.status].label}</dt>
                                        <dd>{formatWhen(selected.statusChangedAt)}</dd>
                                    </>
                                )}
                                {selected.paymentDetails && (
                                    <>
                                        <dt>How to pay</dt>
                                        <dd className="peer-pre">{selected.paymentDetails}</dd>
                                    </>
                                )}
                                {selected.declineReason && (
                                    <>
                                        <dt>Reason</dt>
                                        <dd className="peer-pre">{selected.declineReason}</dd>
                                    </>
                                )}
                            </dl>
                        </DrawerSection>

                        {selected.status === 'OPEN' && selected.role === 'DEBTOR' && (
                            <DrawerSection>
                                <Notice tone="grey">
                                    Pay {selected.peerName} directly, not FamSub. {selected.peerName} marks it paid
                                    once the money arrives.
                                </Notice>
                                {selected.debtorReportedPaidAt ? (
                                    <p className="cab-detail-empty">
                                        You told {selected.peerName} you paid, {formatWhen(selected.debtorReportedPaidAt)}.
                                        Waiting for them to confirm.
                                    </p>
                                ) : (
                                    <button type="button" className="ui-btn is-primary is-block"
                                            onClick={() => void reportPaid(selected)} disabled={busy}>
                                        I’ve paid it
                                    </button>
                                )}
                                <button type="button" className="ui-btn is-block"
                                        onClick={() => void decline(selected)} disabled={busy}>
                                    Decline, I don’t owe this
                                </button>
                            </DrawerSection>
                        )}

                        {selected.status === 'OPEN' && selected.role === 'CREDITOR' && (
                            <DrawerSection>
                                {selected.debtorReportedPaidAt && (
                                    <Notice tone="green">
                                        {selected.peerName} says they paid, {formatWhen(selected.debtorReportedPaidAt)}.
                                        Check that it arrived.
                                    </Notice>
                                )}
                                <button type="button" className="ui-btn is-primary is-block"
                                        onClick={() => void markPaid(selected)} disabled={busy}>
                                    Mark as paid
                                </button>
                                <button type="button" className="ui-btn is-block"
                                        onClick={() => void cancel(selected)} disabled={busy}>
                                    Cancel invoice
                                </button>
                            </DrawerSection>
                        )}

                        {selected.status === 'PAID' && selected.role === 'CREDITOR' && (
                            <DrawerSection>
                                <button type="button" className="ui-btn is-block"
                                        onClick={() => void reopen(selected)} disabled={busy}>
                                    Reopen, it wasn’t paid
                                </button>
                            </DrawerSection>
                        )}
                    </>
                )}
            </Drawer>
        </>
    );
}
