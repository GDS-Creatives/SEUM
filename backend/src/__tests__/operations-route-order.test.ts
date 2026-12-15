import operationsRouter from '../routes/operations';

describe('operations fixed-path route ordering', () => {
  it('registers the driver expense receipt upload endpoint', () => {
    const layers = (operationsRouter as any).stack.filter((layer: any) => layer.route);
    const receipt = layers.find((layer: any) => layer.route.path === '/drivers/expenses/:id/receipt');
    expect(receipt).toBeDefined();
    expect(receipt.route.methods.post).toBe(true);
  });

  it('registers /rate-cards/find before /rate-cards/:id', () => {
    const layers = (operationsRouter as any).stack.filter((layer: any) => layer.route);
    const paths = layers.map((layer: any) => layer.route.path);

    expect(paths.indexOf('/rate-cards/find')).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf('/rate-cards/find')).toBeLessThan(paths.indexOf('/rate-cards/:id'));
  });
});
