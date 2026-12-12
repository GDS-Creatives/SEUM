import { tripGroupSchema, manifestSchema } from '../validators/operations';

describe('nationality validation', () => {
  describe('tripGroupSchema', () => {
    it('accepts a valid ISO country name', () => {
      expect(tripGroupSchema.safeParse({ nationality: 'Saudi Arabia' }).success).toBe(true);
      expect(tripGroupSchema.safeParse({ nationality: 'Egypt' }).success).toBe(true);
      expect(tripGroupSchema.safeParse({ nationality: 'Pakistan' }).success).toBe(true);
      expect(tripGroupSchema.safeParse({ nationality: 'India' }).success).toBe(true);
    });

    it('rejects an invalid nationality like EGAPT', () => {
      const result = tripGroupSchema.safeParse({ nationality: 'EGAPT' });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toContain('valid country');
      }
    });

    it('rejects arbitrary free-text values', () => {
      expect(tripGroupSchema.safeParse({ nationality: 'Atlantis' }).success).toBe(false);
      expect(tripGroupSchema.safeParse({ nationality: '123' }).success).toBe(false);
      expect(tripGroupSchema.safeParse({ nationality: 'Unknown Land' }).success).toBe(false);
    });

    it('allows empty/null nationality (optional field)', () => {
      expect(tripGroupSchema.safeParse({}).success).toBe(true);
      expect(tripGroupSchema.safeParse({ nationality: undefined }).success).toBe(true);
    });

    it('allows null nationality on update', () => {
      expect(tripGroupSchema.safeParse({ nationality: null }).success).toBe(true);
    });
  });

  describe('manifestSchema', () => {
    it('accepts a valid ISO country name', () => {
      expect(manifestSchema.safeParse({ nationality: 'United Kingdom' }).success).toBe(true);
      expect(manifestSchema.safeParse({ nationality: 'Turkey' }).success).toBe(true);
    });

    it('rejects an invalid nationality', () => {
      const result = manifestSchema.safeParse({ nationality: 'EGAPT' });
      expect(result.success).toBe(false);
    });

    it('allows null nationality', () => {
      expect(manifestSchema.safeParse({ nationality: null }).success).toBe(true);
    });

    it('allows empty nationality', () => {
      expect(manifestSchema.safeParse({}).success).toBe(true);
    });
  });
});
