export interface WrappedRequest {
    subscriberId: string;
    year: number;
    birthday?: {from: string; message: string; photoBase64?: string};
}

export interface WrappedPreview {
    subject: string;
    preheader: string;
    email: string;
    html: string;
    previewId: string;
    giftAmount: number | null;
    credited: boolean;
    canGift: boolean;
    state: 'SENDING' | 'SENT' | 'FAILED' | null;
    hasActivity: boolean;
    dryRun: boolean;
}

export interface WrappedResult {
    sent: boolean;
    creditNoteId: string | null;
}
