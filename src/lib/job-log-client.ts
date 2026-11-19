/**
 * Client resolution shared by the offline sync route (STE-540 P9).
 *
 * Mirrors the rule the live field endpoint already uses: take the client the
 * form matched, otherwise find one by name, otherwise create a prospect so a
 * technician is never blocked in the field.
 */

export type QueryTag = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Array<Record<string, unknown>>>;

export interface ClientResolutionInput {
  clientId: number | null;
  customerName: string;
  siteAddress: string | null;
  newCustomerAddress: string | null;
  propertyType: 'residential' | 'commercial';
}

export async function resolveClientForJobLog(
  query: QueryTag,
  input: ClientResolutionInput,
): Promise<number | null> {
  if (input.clientId) return input.clientId;

  const [existing] = await query`
    SELECT id FROM clients
    WHERE LOWER(TRIM(name)) = LOWER(TRIM(${input.customerName}))
    LIMIT 1
  `;
  if (existing) return Number(existing.id);

  const address = input.newCustomerAddress || input.siteAddress || null;
  try {
    // Neon HTTP can commit an INSERT while returning no rows for RETURNING.
    // Allocate the serial id with a SELECT, insert it explicitly, then verify
    // the saved row with a normal SELECT so the job log keeps its client link.
    const [sequence] = await query`
      SELECT nextval(pg_get_serial_sequence('clients', 'id'))::integer AS id
    `;
    const clientId = Number(sequence?.id);
    if (!Number.isSafeInteger(clientId) || clientId <= 0) {
      throw new Error('Could not allocate a client id');
    }

    await query`
      INSERT INTO clients (id, name, address, property_type, client_type, status, created_at)
      VALUES (
        ${clientId},
        ${input.customerName},
        ${address},
        ${input.propertyType},
        'prospect',
        'pending',
        NOW()
      )
    `;

    const [created] = await query`
      SELECT id FROM clients WHERE id = ${clientId} LIMIT 1
    `;
    return created ? Number(created.id) : null;
  } catch (error) {
    console.error('[job-log-client] Auto-create client error:', error);
    return null;
  }
}
