const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

if (!API_BASE_URL) {
    throw new Error('VITE_API_BASE_URL is not defined');
}

export const API_CONFIG = {
    BASE_URL: API_BASE_URL,
    GOOGLE_OAUTH_URL: `${API_BASE_URL}/auth/google`,
    LOGOUT_URL: `${API_BASE_URL}/auth/logout`,
    AUTH_ME_URL: `${API_BASE_URL}/public/auth/me`,
    SUBSCRIPTION_SERVICES_URL: `${API_BASE_URL}/admin/subscription-services`,
    SUBSCRIBERS_URL: `${API_BASE_URL}/admin/subscribers`,
    WRAPPED_PREVIEW_URL: `${API_BASE_URL}/admin/wrapped/preview`,
    WRAPPED_SEND_URL: `${API_BASE_URL}/admin/wrapped/send`,
    CHARGES_URL: `${API_BASE_URL}/admin/charges`,
    MEMBERSHIPS_URL: `${API_BASE_URL}/admin/memberships`,
    COST_CALCULATIONS_URL: `${API_BASE_URL}/admin/cost-calculations`,
    LEDGER_URL: `${API_BASE_URL}/admin/ledger`,
    INVOICES_URL: `${API_BASE_URL}/admin/invoices`,
    ADMIN_ACTIONS_URL: `${API_BASE_URL}/admin/actions`,
    ADMIN_RECOVERY_URL: `${API_BASE_URL}/admin/recovery`,
    ADMIN_ACCOUNTS_URL: `${API_BASE_URL}/admin/accounts`,
    ADMIN_INVITES_URL: `${API_BASE_URL}/admin/invites`,
    ADMIN_FINANCE_SUMMARY_URL: `${API_BASE_URL}/admin/finance/summary`,
    ADMIN_BANK_PAYMENTS_URL: `${API_BASE_URL}/admin/bank-payments`,
    ADMIN_BANK_CHARGES_URL: `${API_BASE_URL}/admin/bank-charges`,
    ADMIN_CREDIT_NOTES_URL: `${API_BASE_URL}/admin/credit-notes`,
    PUBLIC_PAY_URL: `${API_BASE_URL}/public/pay`,
    ADMIN_INVITES_ACCEPT_URL: `${API_BASE_URL}/admin-invites/accept`,
    SUBSCRIBER_CABINET_URL: `${API_BASE_URL}/subscriber/cabinet`,
    SUBSCRIBER_INVOICES_URL: `${API_BASE_URL}/subscriber/invoices`,
    SUBSCRIBER_PAYMENTS_URL: `${API_BASE_URL}/subscriber/payments`,
    SUBSCRIBER_PEERS_URL: `${API_BASE_URL}/subscriber/peers`,
    FRIEND_PAYMENT_URL: (id: string) => `${API_BASE_URL}/subscriber/peers/connections/${encodeURIComponent(id)}/payment`,
    FRIEND_PAYMENT_ACCESS_URL: (id: string) => `${API_BASE_URL}/subscriber/peers/connections/${encodeURIComponent(id)}/payment-access`,
    LOGIN_SUCCESS_URL: '/dashboard',
    LOGIN_FAILURE_URL: '/login?error=true',
} as const;

/**
 * fetch() for every backend call. The API authenticates with a cross-subdomain
 * session cookie, so credentials default to 'include'. Every request also
 * carries `X-Requested-With: XMLHttpRequest`: the backend rejects state-changing
 * requests without it, and a custom header forces a CORS preflight that only
 * the FamSub origin passes (CSRF protection). Caller headers are merged, not
 * replaced, so Content-Type and friends survive.
 */
export const apiFetch = (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set('X-Requested-With', 'XMLHttpRequest');
    return fetch(input, {
        ...init,
        credentials: init.credentials ?? 'include',
        headers,
    });
};

// A subscriber's public pay page: the link their emails carry.
export const getPayPageUrl = (payToken: string) => `${window.location.origin}/pay/${payToken}`;

// Helper function to get invoice PDF URL
export const getInvoicePdfUrl = (invoiceId: string) => {
    return `${API_CONFIG.INVOICES_URL}/${invoiceId}/pdf`;
};


// Google Console OAuth Configuration (for reference only)
// Local redirect URI: http://localhost:8888/v1/login/oauth2/code/google
// Prod redirect URI: https://api.famsub.almonium.com/v1/login/oauth2/code/google
