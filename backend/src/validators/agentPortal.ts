import { z } from 'zod';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const agentTripsQuerySchema = z.object({
  status: z.string().max(50).optional(),
  from: z.string().regex(DATE_RE).optional(),
  to: z.string().regex(DATE_RE).optional(),
});

export const agentInvoicesQuerySchema = z.object({
  status: z.enum(['draft', 'issued', 'paid', 'overdue', 'cancelled', 'refunded']).optional(),
  from: z.string().regex(DATE_RE).optional(),
  to: z.string().regex(DATE_RE).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(50),
});

export const agentPaymentsQuerySchema = z.object({
  from: z.string().regex(DATE_RE).optional(),
  to: z.string().regex(DATE_RE).optional(),
});

export const agentPortalLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().min(1).max(255).optional(),
});

export type AgentTripsQuery = z.infer<typeof agentTripsQuerySchema>;
export type AgentInvoicesQuery = z.infer<typeof agentInvoicesQuerySchema>;
export type AgentPaymentsQuery = z.infer<typeof agentPaymentsQuerySchema>;
export type AgentPortalLoginInput = z.infer<typeof agentPortalLoginSchema>;
