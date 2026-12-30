import {useState} from 'react';
import {getPayPageUrl} from '../config/api';
import {Dialog} from '../ui/components';
import {useToast} from './ToastContext';

export default function SharePaymentLink({token}: {token: string}) {
    const [open, setOpen] = useState(false);
    const {showSuccess, showError} = useToast();
    const url = getPayPageUrl(token);

    const share = async (native: boolean) => {
        try {
            if (native) {
                await navigator.share({title: 'FamSub payment', url});
            } else {
                await navigator.clipboard.writeText(url);
                showSuccess('Payment link copied');
            }
            setOpen(false);
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') return;
            showError('Couldn’t share the link', 'Select and copy the link below.');
        }
    };

    return (
        <>
            <button type="button" className="ui-link-btn is-green" onClick={() => setOpen(true)}>
                Share payment link
            </button>
            <Dialog open={open} title="Share your payment link" onClose={() => setOpen(false)}
                    footer={<>
                        <button type="button" className="ui-btn" onClick={() => setOpen(false)}>Close</button>
                        <button type="button" className="ui-btn is-primary" onClick={() => void share(false)}>Copy link</button>
                        {typeof navigator.share === 'function' && (
                            <button type="button" className="ui-btn is-primary" onClick={() => void share(true)}>Share</button>
                        )}
                    </>}>
                <p className="ui-dialog-text">
                    Anyone with this link can pay for you and see your name, credit and open invoices without signing in.
                    The link stays active for future bills. For access you can revoke, use Friends.
                </p>
                <input className="ui-input" aria-label="Payment link" readOnly value={url} onFocus={e => e.target.select()}/>
            </Dialog>
        </>
    );
}
