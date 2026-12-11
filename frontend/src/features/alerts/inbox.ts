/** Where a message in the bell leads, by what it is about. */
const PAGES: Record<string, string> = {
  booking: 'bookings', maintenance: 'maintenance', sample: 'samples', meeting: 'lab-meetings', subscription: 'your-plan', sop_share: 'sops', outside_request: 'core-billing',
  stock_low: 'inventory', stock_expiry: 'inventory', sample_expiry: 'samples', calibration: 'equipment', freezer: 'iot-dashboard',
  request: 'requests', backup: 'data-transfer',
};
export const pageFor = (n: { entity_type?: string; entity_id?: string }): string => PAGES[(n.entity_type === 'alert' ? n.entity_id : n.entity_type) ?? ''] ?? '';
