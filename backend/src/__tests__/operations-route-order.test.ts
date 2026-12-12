import operationsRouter from '../routes/operations';

describe('operations fixed-path route ordering', () => {
  it('registers /rate-cards/find before /rate-cards/:id', () => {
    const layers = (operationsRouter as any).stack.filter((layer: any) => layer.route);
    const paths = layers.map((layer: any) => layer.route.path);

    expect(paths.indexOf('/rate-cards/find')).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf('/rate-cards/find')).toBeLessThan(paths.indexOf('/rate-cards/:id'));
  });
});
