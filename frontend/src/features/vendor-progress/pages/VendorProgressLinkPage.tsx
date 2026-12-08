import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { FormField } from '@/components/ui/FormField';
import { TextInput } from '@/components/ui/TextInput';
import { requestPortalLink } from '../hooks/useVendorProgress';

/** A vendor asks for a progress link at any time. It is only emailed to a contact on file. */
export function VendorProgressLinkPage() {
  const [email, setEmail] = useState('');
  const [contract, setContract] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (!email.includes('@') || !contract.trim()) return setError('Enter your email and the contract number.');
    setError(null);
    setBusy(true);
    try {
      setMessage(await requestPortalLink(email, contract));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-center text-2xl font-bold text-secondary-900">Report progress or request a payment</h1>
      <p className="mt-2 text-center text-sm text-secondary-600">
        Enter the email we have on file for your company and the contract number. We will email you a secure link.
      </p>
      <Card padding="md" className="mt-6">
        {message ? <Alert variant="success" title="Check your email">{message}</Alert> : (
          <div className="space-y-4">
            <FormField label="Your email" htmlFor="vl-email" required>
              <TextInput id="vl-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </FormField>
            <FormField label="Contract number" htmlFor="vl-contract" required hint="It is on your signed contract.">
              <TextInput id="vl-contract" value={contract} onChange={(e) => setContract(e.target.value)} />
            </FormField>
            {error && <Alert variant="danger" title="Not sent">{error}</Alert>}
            <Button className="w-full" onClick={send} isLoading={busy}>Email me a link</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
