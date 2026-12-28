import {lazy, Suspense, type KeyboardEvent, useCallback, useEffect, useMemo, useState} from 'react';
import {API_CONFIG} from '../../config/api';
import {useToast} from '../../components/ToastContext';
import {EmptyState, PageHeader, Segmented, TableSkeleton, Tag, type Tone} from '../../ui/components';
import {currentMonth, formatInstantDate, formatMoney, formatMonth} from '../../ui/format';
import {useAdminNav} from '../adminNavContext';
import type {FinanceSummary} from '../../types/finance';
import type {MembershipResponse} from '../../types/membership';
import type {SubscriberResponse} from '../../types/subscriber';
import type {SubscriptionServiceResponse} from '../../types/subscription';
import {activeMemberCounts, archivedSince, getAllMemberships, getJson, getServices, isActiveIn, sortByName} from './people';
import SubscriberDetailDrawer from './SubscriberDetailDrawer';
import SubscriberFormDrawer from './SubscriberFormDrawer';
import './Subscribers.css';
import {fullName, primeSubscriberNames} from '../subscriberNames';
import {SortHeader} from '../../ui/sorting';
import {useSort} from '../../ui/useSort';

const WrappedDrawer = lazy(() => import('./WrappedDrawer'));

type Filter = 'everyone' | 'owes' | 'credit' | 'exempt';
type View = 'active' | 'archived';

interface Row {
    subscriber: SubscriberResponse;
    services: string[];
    owes: number;
    status: { label: string; tone: Tone };
}

/** onService: on a service now or later (an open end, or an end not yet passed). */
const statusOf = (subscriber: SubscriberResponse, owes: number, onService: boolean): Row['status'] => {
    if (subscriber.archived) return {label: 'Archived', tone: 'grey'};
    if (subscriber.billingExempt) return {label: 'Exempt', tone: 'grey'};
    if (owes > 0) return {label: 'Owes', tone: 'slate'};
    // Off every service but still holding money: stays out of the archive until it is spent or refunded.
    if (subscriber.balance > 0 && !onService) return {label: 'Holds credit', tone: 'green'};
    if (subscriber.balance > 0) return {label: 'Credit', tone: 'green'};
    return {label: 'Settled', tone: 'green'};
};

const matches = (row: Row, filter: Filter) => {
    if (filter === 'owes') return row.owes > 0;
    // Owes is already net of the balance, so credit counts only when nothing is left owing.
    if (filter === 'credit') return row.owes <= 0 && row.subscriber.balance > 0;
    if (filter === 'exempt') return row.subscriber.billingExempt;
    return true;
};

export default function Subscribers() {
    const {showError} = useToast();
    const {refreshCounts} = useAdminNav();
    const [subscribers, setSubscribers] = useState<SubscriberResponse[]>([]);
    const [services, setServices] = useState<SubscriptionServiceResponse[]>([]);
    const [memberships, setMemberships] = useState<MembershipResponse[]>([]);
    const [debts, setDebts] = useState<Map<string, number> | null>(null);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState<Filter>('everyone');
    const [view, setView] = useState<View>('active');
    const [wrapped, setWrapped] = useState(false);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    /** undefined: no form; null: adding; a subscriber: editing. */
    const [formFor, setFormFor] = useState<SubscriberResponse | null | undefined>(undefined);

    const load = useCallback(async () => {
        try {
            const [loadedSubscribers, loadedServices] = await Promise.all([
                getJson<SubscriberResponse[]>(API_CONFIG.SUBSCRIBERS_URL, 'Could not load subscribers'),
                getServices()
            ]);
            setSubscribers(sortByName(loadedSubscribers));
            primeSubscriberNames(loadedSubscribers);
            setServices(loadedServices);
            const [loadedMemberships, summary] = await Promise.all([
                getAllMemberships(loadedServices),
                getJson<FinanceSummary>(API_CONFIG.ADMIN_FINANCE_SUMMARY_URL, 'Could not load debts').catch(() => null)
            ]);
            setMemberships(loadedMemberships);
            setDebts(summary
                ? new Map(summary.debtors.map((debtor) => [debtor.subscriberId, Number(debtor.netDebt)]))
                : null);
        } catch (error) {
            showError('Could not load subscribers', error instanceof Error ? error.message : undefined);
        } finally {
            setLoading(false);
        }
    }, [showError]);

    useEffect(() => {
        load();
    }, [load]);

    const month = currentMonth();

    const rows = useMemo<Row[]>(() => {
        const serviceNames = new Map(services.map((service) => [service.id, service.name]));
        const servicesBySubscriber = new Map<string, string[]>();
        const onService = new Set<string>();
        for (const membership of memberships) {
            if (!membership.endMonth || membership.endMonth >= month) onService.add(membership.subscriberId);
            if (!isActiveIn(membership, month)) continue;
            const list = servicesBySubscriber.get(membership.subscriberId) ?? [];
            list.push(serviceNames.get(membership.subscriptionServiceId) ?? membership.subscriptionServiceName);
            servicesBySubscriber.set(membership.subscriberId, list);
        }
        return subscribers.map((subscriber) => {
            const owes = debts?.get(subscriber.id) ?? 0;
            return {
                subscriber,
                services: (servicesBySubscriber.get(subscriber.id) ?? []).sort(),
                owes,
                status: statusOf(subscriber, owes, onService.has(subscriber.id))
            };
        });
    }, [subscribers, services, memberships, debts, month]);

    const membersByServiceName = useMemo(() => {
        const counts = activeMemberCounts(memberships, month);
        return new Map(services.map((service) => [service.name, counts.get(service.id) ?? 0]));
    }, [memberships, services, month]);

    const query = search.trim().toLocaleLowerCase();
    const searched = query
        ? rows.filter((row) => `${row.subscriber.name} ${row.subscriber.surname ?? ''}`.toLocaleLowerCase().includes(query))
        : rows;
    const activeRows = searched.filter((row) => !row.subscriber.archived);
    // Most recently archived first.
    const archivedRows = searched
        .filter((row) => row.subscriber.archived)
        .map((row) => ({row, since: Date.parse(archivedSince(row.subscriber))}))
        .sort((a, b) => b.since - a.since)
        .map(({row}) => row);
    const archivedTotal = rows.filter((row) => row.subscriber.archived).length;
    // A search in the main list also finds archived people, tagged Archived, after everyone else.
    const visible = view === 'archived'
        ? archivedRows
        : [...activeRows.filter((row) => matches(row, filter)), ...(query ? archivedRows : [])];
    const STATUS_ORDER = ['Owes', 'Holds credit', 'Credit', 'Settled', 'Exempt', 'Archived'];
    const {sorted, sort, toggle} = useSort(visible, {
        name: (row: Row) => fullName(row.subscriber),
        services: (row: Row) => row.services.join(', '),
        owes: (row: Row) => row.owes,
        balance: (row: Row) => row.subscriber.balance,
        status: (row: Row) => -STATUS_ORDER.indexOf(row.status.label),
        wasOn: (row: Row) => row.subscriber.formerServices.join(', '),
        ended: (row: Row) => row.subscriber.lastMembershipEndMonth,
        lastPaid: (row: Row) => row.subscriber.lastInvoicePaidAt
    });
    const countOf = (value: Filter) => activeRows.filter((row) => matches(row, value)).length;

    const openOnKey = (event: KeyboardEvent, id: string) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setSelectedId(id);
        }
    };

    const selected = subscribers.find((subscriber) => subscriber.id === selectedId) ?? null;

    const afterChange = async () => {
        await load();
        refreshCounts();
    };

    const addButton = (
        <button type="button" className="ui-btn is-primary" onClick={() => setFormFor(null)}>Add subscriber</button>
    );

    return (
        <>
            <PageHeader eyebrow="People" title="Subscribers" actions={<>
                <button type="button" className="ui-btn" disabled={!subscribers.length} onClick={() => setWrapped(true)}>Wrapped</button>
                {addButton}
            </>}/>
            <div className="ui-page-body sub-body">
                <div className="ui-filters">
                    <Segmented<View>
                        ariaLabel="List"
                        value={view}
                        onChange={setView}
                        options={[
                            {value: 'active', label: 'Active', count: rows.length - archivedTotal},
                            {value: 'archived', label: 'Archived', count: archivedTotal}
                        ]}
                    />
                    <input
                        type="search"
                        className="ui-input is-compact sub-search"
                        placeholder="Search by name"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        aria-label="Search by name"
                    />
                    {view === 'active' && <Segmented<Filter>
                        ariaLabel="Show"
                        value={filter}
                        onChange={setFilter}
                        options={[
                            {value: 'everyone', label: 'Everyone', count: countOf('everyone')},
                            {value: 'owes', label: 'Owes', count: countOf('owes')},
                            {value: 'credit', label: 'Credit', count: countOf('credit')},
                            {value: 'exempt', label: 'Exempt', count: countOf('exempt')}
                        ]}
                    />}
                    {view === 'archived' && <span className="ui-filter-note">Most recently archived first</span>}
                </div>

                {loading ? (
                    <TableSkeleton columns="1.3fr 1fr 112px 100px 88px" rows={10}/>
                ) : subscribers.length === 0 ? (
                    <EmptyState title="No subscribers yet" action={addButton}>
                        Add the people who share the family’s subscriptions. They sign in with the email you enter.
                    </EmptyState>
                ) : view === 'archived' && archivedTotal === 0 ? (
                    <EmptyState title="Nobody is archived">
                        Someone moves here on their own once they are on no service, owe nothing and hold no credit.
                    </EmptyState>
                ) : visible.length === 0 ? (
                    <EmptyState title="Nobody matches">Try another name or filter.</EmptyState>
                ) : view === 'archived' ? (
                    <div className="ui-table-wrap">
                        <table className="ui-table sub-table">
                            <thead>
                            <tr>
                                <SortHeader column="name" label="Name" sort={sort} onSort={toggle}/>
                                <SortHeader column="wasOn" label="Was on" sort={sort} onSort={toggle}/>
                                <SortHeader column="ended" label="Last membership ended" sort={sort} onSort={toggle}/>
                                <SortHeader column="lastPaid" label="Last invoice paid" sort={sort} onSort={toggle} className="is-num"/>
                            </tr>
                            </thead>
                            <tbody>
                            {sorted.map(({subscriber}) => (
                                <tr
                                    key={subscriber.id}
                                    className={`is-clickable ${subscriber.id === selectedId ? 'is-selected' : ''}`}
                                    onClick={() => setSelectedId(subscriber.id)}
                                    onKeyDown={(event) => openOnKey(event, subscriber.id)}
                                    tabIndex={0}
                                    aria-label={`Open ${subscriber.name}`}
                                >
                                    <td>
                                        <span className="sub-name">{fullName(subscriber)}</span>
                                        <span className="ui-cell-sub is-mono sub-email">{subscriber.email}</span>
                                    </td>
                                    <td className="sub-services">
                                        {subscriber.formerServices.length > 0 ? subscriber.formerServices.join(', ') : 'Never on a service'}
                                    </td>
                                    <td className="sub-services">{formatMonth(subscriber.lastMembershipEndMonth)}</td>
                                    <td className="is-num sub-services">
                                        {subscriber.billingExempt
                                            ? 'Exempt · created paid'
                                            : formatInstantDate(subscriber.lastInvoicePaidAt)}
                                    </td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div className="ui-table-wrap">
                        <table className="ui-table sub-table">
                            <thead>
                            <tr>
                                <SortHeader column="name" label="Name" sort={sort} onSort={toggle}/>
                                <SortHeader column="services" label="Services" sort={sort} onSort={toggle}/>
                                <SortHeader column="owes" label="Owes" sort={sort} onSort={toggle} className="is-num"/>
                                <SortHeader column="balance" label="Balance" sort={sort} onSort={toggle} className="is-num"/>
                                <SortHeader column="status" label="Status" sort={sort} onSort={toggle} className="is-num"/>
                            </tr>
                            </thead>
                            <tbody>
                            {sorted.map(({subscriber, services: names, owes, status}) => (
                                <tr
                                    key={subscriber.id}
                                    className={`is-clickable ${subscriber.id === selectedId ? 'is-selected' : ''}`}
                                    onClick={() => setSelectedId(subscriber.id)}
                                    onKeyDown={(event) => openOnKey(event, subscriber.id)}
                                    tabIndex={0}
                                    aria-label={`Open ${subscriber.name}`}
                                >
                                    <td>
                                        <span className="sub-name">{fullName(subscriber)}</span>
                                        <span className="ui-cell-sub is-mono sub-email">{subscriber.email}</span>
                                    </td>
                                    <td className="sub-services">{names.length > 0 ? names.join(', ') : '—'}</td>
                                    <td className={`is-num ${owes > 0 ? '' : 'sub-zero'}`}>
                                        {debts !== null && owes > 0 ? formatMoney(owes) : '—'}
                                    </td>
                                    {subscriber.balance > 0 && owes > 0 ? (
                                        // Too small to pay any one invoice, so it sits on the balance; Owes already subtracts it.
                                        <td className="is-num sub-zero">
                                            {formatMoney(subscriber.balance)}
                                            <span className="ui-cell-sub">counted in owes</span>
                                        </td>
                                    ) : (
                                        <td className={`is-num ${subscriber.balance > 0 ? 'sub-credit' : 'sub-zero'}`}>
                                            {subscriber.balance > 0 ? formatMoney(subscriber.balance) : '—'}
                                        </td>
                                    )}
                                    <td className="is-num"><Tag tone={status.tone}>{status.label}</Tag></td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                        {view === 'active' && archivedTotal > 0 && (
                            <div className="ui-table-footer">
                                <span>{archivedTotal} archived: no memberships, no debt, zero balance</span>
                                <button type="button" className="ui-link-btn" onClick={() => setView('archived')}>
                                    Show archived →
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {wrapped && (
                <Suspense fallback={<TableSkeleton/>}>
                    <WrappedDrawer subscribers={subscribers} initial={selected}
                        onClose={() => setWrapped(false)} onChanged={afterChange}/>
                </Suspense>
            )}

            {selected && !wrapped && formFor === undefined && (
                <SubscriberDetailDrawer
                    key={selected.id}
                    subscriber={selected}
                    membersByServiceName={membersByServiceName}
                    memberships={memberships.filter((membership) => membership.subscriberId === selected.id)}
                    services={services}
                    onClose={() => setSelectedId(null)}
                    onEdit={() => setFormFor(selected)}
                    onWrapped={() => setWrapped(true)}
                    onChanged={afterChange}
                    onDeleted={() => {
                        setSelectedId(null);
                        afterChange();
                    }}
                />
            )}

            {formFor !== undefined && (
                <SubscriberFormDrawer
                    subscriber={formFor}
                    onClose={() => setFormFor(undefined)}
                    onSaved={(saved) => {
                        setFormFor(undefined);
                        setSelectedId(saved.id);
                        afterChange();
                    }}
                />
            )}
        </>
    );
}
