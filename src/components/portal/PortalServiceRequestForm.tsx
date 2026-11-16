'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';

interface Props {
  services: string[];
  defaultAddress: string;
  contactEmail: string;
}

export default function PortalServiceRequestForm({ services, defaultAddress, contactEmail }: Props) {
  const [serviceType, setServiceType] = useState('');
  const [priority, setPriority] = useState('medium');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState(defaultAddress);
  const [city, setCity] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      const res = await fetch('/api/portal/service-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceType, priority, description, address, city }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not submit the service request.');
        return;
      }
      setDuplicateWarning(Boolean(data.duplicateWarning));
      setCreated(true);
    } catch {
      setError('Connection error. Try again.');
    } finally {
      setSaving(false);
    }
  }

  if (created) {
    return (
      <div className="rounded-xl border border-green-200 bg-green-50 p-6">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 text-green-700" />
          <div>
            <h2 className="text-base font-semibold text-green-900">Request submitted</h2>
            <p className="mt-1 text-sm text-green-800">
              The office will contact you at {contactEmail}.
            </p>
            {duplicateWarning && (
              <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                You already have an open request for this service at this address. The office will
                combine the two requests.
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-3">
              <Link
                href="/portal/service-requests"
                className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800"
              >
                View service requests
              </Link>
              <button
                type="button"
                onClick={() => {
                  setCreated(false);
                  setDuplicateWarning(false);
                  setServiceType('');
                  setPriority('medium');
                  setDescription('');
                }}
                className="rounded-lg border border-green-300 px-4 py-2 text-sm font-medium text-green-800 hover:bg-green-100"
              >
                Submit another
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
          <p className="text-sm text-red-800">{error}</p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="request-service-type" className="mb-1.5 block text-sm font-medium text-slate-700">
            Service
          </label>
          <select
            id="request-service-type"
            required
            value={serviceType}
            onChange={(event) => setServiceType(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          >
            <option value="">Select a service</option>
            {services.map((service) => (
              <option key={service} value={service}>
                {service}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="request-priority" className="mb-1.5 block text-sm font-medium text-slate-700">
            Priority
          </label>
          <select
            id="request-priority"
            required
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          >
            <option value="low">Low - within 2 weeks</option>
            <option value="medium">Medium - within 1 week</option>
            <option value="high">High - within 3 days</option>
            <option value="emergency">Emergency - as soon as possible</option>
          </select>
        </div>

        <div>
          <label htmlFor="request-address" className="mb-1.5 block text-sm font-medium text-slate-700">
            Street address
          </label>
          <input
            id="request-address"
            required
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>

        <div>
          <label htmlFor="request-city" className="mb-1.5 block text-sm font-medium text-slate-700">
            City
          </label>
          <input
            id="request-city"
            required
            value={city}
            onChange={(event) => setCity(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>
      </div>

      <div>
        <label htmlFor="request-description" className="mb-1.5 block text-sm font-medium text-slate-700">
          What are you seeing?
        </label>
        <textarea
          id="request-description"
          required
          minLength={10}
          maxLength={2000}
          rows={5}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Describe the pest, where you see it, and how long it has been happening."
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Emergency? Call{' '}
          <a href="tel:4846432225" className="font-medium text-green-700">484-643-2225</a>.
        </p>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-60"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Submit request
        </button>
      </div>
    </form>
  );
}
