'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';

interface Props {
  earliestDate: string;
  services: string[];
  timeSlots: string[];
  defaultAddress: string;
  defaultCity: string;
  contactEmail: string;
}

export default function PortalAppointmentForm({
  earliestDate,
  services,
  timeSlots,
  defaultAddress,
  defaultCity,
  contactEmail,
}: Props) {
  const [serviceType, setServiceType] = useState('');
  const [preferredDate, setPreferredDate] = useState('');
  const [preferredTime, setPreferredTime] = useState('');
  const [urgency, setUrgency] = useState('medium');
  const [address, setAddress] = useState(defaultAddress);
  const [city, setCity] = useState(defaultCity);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      const res = await fetch('/api/portal/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceType,
          preferredDate,
          preferredTime,
          urgency,
          address,
          city,
          message,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not submit the appointment request.');
        return;
      }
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
            <h2 className="text-base font-semibold text-green-900">Appointment request received</h2>
            <p className="mt-1 text-sm text-green-800">
              The office will contact you at {contactEmail} to confirm the visit.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link
                href="/portal/appointments"
                className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800"
              >
                View appointments
              </Link>
              <button
                type="button"
                onClick={() => {
                  setCreated(false);
                  setServiceType('');
                  setPreferredDate('');
                  setPreferredTime('');
                  setUrgency('medium');
                  setMessage('');
                }}
                className="rounded-lg border border-green-300 px-4 py-2 text-sm font-medium text-green-800 hover:bg-green-100"
              >
                Request another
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
          <label htmlFor="serviceType" className="mb-1.5 block text-sm font-medium text-slate-700">
            Service
          </label>
          <select
            id="serviceType"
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
          <label htmlFor="preferredDate" className="mb-1.5 block text-sm font-medium text-slate-700">
            Preferred date
          </label>
          <input
            id="preferredDate"
            type="date"
            required
            min={earliestDate}
            value={preferredDate}
            onChange={(event) => setPreferredDate(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
          <p className="mt-1 text-xs text-slate-500">Earliest available request date is {earliestDate}.</p>
        </div>

        <div>
          <label htmlFor="preferredTime" className="mb-1.5 block text-sm font-medium text-slate-700">
            Preferred time window
          </label>
          <select
            id="preferredTime"
            required
            value={preferredTime}
            onChange={(event) => setPreferredTime(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          >
            <option value="">Select a window</option>
            {timeSlots.map((slot) => (
              <option key={slot} value={slot}>
                {slot}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="urgency" className="mb-1.5 block text-sm font-medium text-slate-700">
            Urgency
          </label>
          <select
            id="urgency"
            required
            value={urgency}
            onChange={(event) => setUrgency(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          >
            <option value="low">Low - within 2 weeks</option>
            <option value="medium">Medium - within 1 week</option>
            <option value="high">High - within 3 days</option>
            <option value="emergency">Emergency - as soon as possible</option>
          </select>
        </div>

        <div>
          <label htmlFor="address" className="mb-1.5 block text-sm font-medium text-slate-700">
            Street address
          </label>
          <input
            id="address"
            required
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="123 Main Street"
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>

        <div>
          <label htmlFor="city" className="mb-1.5 block text-sm font-medium text-slate-700">
            City
          </label>
          <input
            id="city"
            required
            value={city}
            onChange={(event) => setCity(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>
      </div>

      <div>
        <label htmlFor="message" className="mb-1.5 block text-sm font-medium text-slate-700">
          What can we help with? <span className="font-normal text-slate-400">(optional)</span>
        </label>
        <textarea
          id="message"
          rows={4}
          maxLength={2000}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          For an emergency, call{' '}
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
