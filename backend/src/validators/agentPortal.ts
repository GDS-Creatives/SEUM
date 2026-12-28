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

export const agentRequestCreateSchema = z.object({
  requestType: z.enum(['new_booking', 'change_request']).default('new_booking'),
  bookingId: z.string().uuid().optional(),
  tripId: z.string().uuid().optional(),
  reason: z.string().max(2000).optional(),
  payload: z.record(z.unknown()).default({}),
});

export const agentRequestListQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
});

export const agentRequestDecisionSchema = z.object({
  decisionNote: z.string().max(2000).optional(),
  reason: z.string().max(2000).optional(),
});

export type AgentRequestCreateInput = z.infer<typeof agentRequestCreateSchema>;
export type AgentRequestListQuery = z.infer<typeof agentRequestListQuerySchema>;
export type AgentRequestDecisionInput = z.infer<typeof agentRequestDecisionSchema>;

export const agentPortalLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().min(1).max(255).optional(),
});

export type AgentTripsQuery = z.infer<typeof agentTripsQuerySchema>;
export type AgentInvoicesQuery = z.infer<typeof agentInvoicesQuerySchema>;
export type AgentPaymentsQuery = z.infer<typeof agentPaymentsQuerySchema>;
export type AgentPortalLoginInput = z.infer<typeof agentPortalLoginSchema>;
