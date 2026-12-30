/**
 * Debts subscribers track between themselves (GET /subscriber/peers). FamSub
 * only keeps the record: the money moves directly between the two of them.
 */
export interface PeerOverviewResponse {
    connections: PeerConnectionResponse[];
    invoices: PeerInvoiceResponse[];
    /** Open invoices the signed-in subscriber issued. */
    totalOwedToMe: number;
    /** Open invoices issued to the signed-in subscriber. */
    totalIOwe: number;
}

export type PeerConnectionDirection = 'OUTGOING' | 'INCOMING';
export type PeerConnectionStatus = 'PENDING' | 'ACCEPTED';

/**
 * A connection from the signed-in subscriber's side. An outgoing request that
 * is not accepted carries only the email they typed: no id and no name.
 */
export interface PeerConnectionResponse {
    id: string;
    direction: PeerConnectionDirection;
    status: PeerConnectionStatus;
    peerSubscriberId: string | null;
    peerName: string | null;
    peerEmail: string;
    canPayForMe: boolean;
    canPayForPeer: boolean;
    createdAt: string;
}

export interface PeerConnectionRequest {
    email: string;
}

/** Which side of the invoice the signed-in subscriber is on. */
export type PeerInvoiceRole = 'CREDITOR' | 'DEBTOR';
export type PeerInvoiceStatus = 'OPEN' | 'PAID' | 'DECLINED' | 'CANCELLED';

export interface PeerInvoiceResponse {
    id: string;
    role: PeerInvoiceRole;
    peerSubscriberId: string;
    peerName: string;
    amount: number;
    description: string;
    /** How the creditor wants to be paid. */
    paymentDetails: string | null;
    status: PeerInvoiceStatus;
    createdAt: string;
    statusChangedAt: string;
    /** The debtor said they paid; only the creditor's mark makes it PAID. */
    debtorReportedPaidAt: string | null;
    declineReason: string | null;
}

export interface PeerInvoiceCreateRequest {
    debtorSubscriberId: string;
    amount: number;
    description: string;
    paymentDetails: string | null;
}

export interface PeerInvoiceDeclineRequest {
    reason: string | null;
}
