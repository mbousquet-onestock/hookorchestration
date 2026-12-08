// Example payload of the sourcing hook (shape of "Sourcing Extensibility - How to develop your extension"), used by
// the test of the Configuration tab, scripts/send-hook.ts and the tests. Shared server/browser code: no import.
export const samplePayload = (siteId: string) => ({
  context: { site_id: siteId, order_id: 'ORDER-TEST-001', ruleset_id: 'ruleset_ecom', rule_index: 0 },
  sourcing_candidates: [
    {
      endpoint_id: 'store_paris_01',
      items: [
        { item_id: 'SKU_SHIRT_RED_M', availabilities: [{ quantity: 1 }] },
        { item_id: 'SKU_PANTS_BLUE_32', availabilities: [{ quantity: 0 }] },
      ],
    },
    {
      endpoint_id: 'store_lyon_02',
      items: [
        { item_id: 'SKU_SHIRT_RED_M', availabilities: [{ quantity: 3 }] },
        { item_id: 'SKU_PANTS_BLUE_32', availabilities: [{ quantity: 5 }] },
      ],
    },
    {
      endpoint_id: 'warehouse_01',
      items: [
        { item_id: 'SKU_SHIRT_RED_M', availabilities: [{ quantity: 120 }] },
        { item_id: 'SKU_PANTS_BLUE_32', availabilities: [{ quantity: 80, eta: 1767225600 }] },
      ],
    },
  ],
  additional_data: {
    order: {
      sales_channel: 'web',
      delivery: { type: 'home', carrier: 'colissimo' },
      order_items: [
        { item_id: 'SKU_SHIRT_RED_M', quantity: 2 },
        { item_id: 'SKU_PANTS_BLUE_32', quantity: 1 },
      ],
    },
    candidates_endpoints: [
      { id: 'store_paris_01', classification: { endpoint_type: ['store'] }, tags: [1], modules: ['ship_from_store'] },
      { id: 'store_lyon_02', classification: { endpoint_type: ['store'] }, tags: [1], modules: ['ship_from_store'] },
      { id: 'warehouse_01', classification: { endpoint_type: ['warehouse'] }, tags: [], modules: [] },
    ],
    items: [],
  },
});
