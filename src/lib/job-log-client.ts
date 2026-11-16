/**
 * Client resolution shared by the offline sync route (STE-540 P9).
 *
 * Mirrors the rule the live field endpoint already uses: take the client the
 * form matched, otherwise find one by name, otherwise create a prospect so a
 * technician is never blocked in the field.
 */

import { sql } from './db';

export interface ClientResolutionInput {
  clientId: number | null;
  customerName: string;
  siteAddress: string | null;
  newCustomerAddress: string | null;
  propertyType: 'residential' | 'commercial';
}

export async function resolveClientForJobLog(
  input: ClientResolutionInput,
): Promise<number | null> {
  if (input.clientId) return input.clientId;

  const [existing] = await sql`
    SELECT id FROM clients
    WHERE LOWER(TRIM(name)) = LOWER(TRIM(${input.customerName}))
    LIMIT 1
  `;
  if (existing) return existing.id;

  const address = input.newCustomerAddress || input.siteAddress || null;
  try {
    const [created] = await sql`
      INSERT INTO clients (name, address, property_type, client_type, status, created_at)
      VALUES (
        ${input.customerName},
        ${address},
        ${input.propertyType},
        'prospect',
        'pending',
        NOW()
      )
      RETURNING id
    `;
    return created?.id ?? null;
  } catch (error) {
    console.error('[job-log-client] Auto-create client error:', error);
    return null;
  }
}
