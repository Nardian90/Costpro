export function makeAdjustPayload(overrides = {}) {
  return {
    productId: process.env.E2E_TEST_PRODUCT_ID || '00000000-0000-0000-0000-000000000001',
    storeId:   process.env.E2E_TEST_STORE_ID   || '00000000-0000-0000-0000-000000000002',
    quantity: 10,
    movementType: 'add',
    version: 1,
    reason: 'E2E test adjustment',
    ...overrides,
  };
}

/** Clave de idempotencia para vales E2E (misma forma que la UI: vale_<ms>_<rand>). */
export function makeValeIdempotencyKey(): string {
  return `vale_e2e_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
