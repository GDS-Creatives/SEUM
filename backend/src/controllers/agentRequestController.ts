import { Request, Response, NextFunction } from 'express';
import * as agentRequestService from '../services/agentRequestService';
import {
  agentRequestDecisionSchema,
  agentRequestListQuerySchema,
} from '../validators/agentPortal';
import { sendSuccess } from '../utils/response';

function actorFrom(req: Request) {
  return {
    userId: req.user!.userId,
    ipAddress: req.ip || null,
    userAgent: req.headers['user-agent'] || null,
  };
}

export async function listRequests(req: Request, res: Response, next: NextFunction) {
  try {
    const params = agentRequestListQuerySchema.parse(req.query);
    const rows = await agentRequestService.listAgentRequests(req.user!.tenantId, params);
    sendSuccess(res, rows, 'Agent requests retrieved');
  } catch (err) { next(err); }
}

export async function approveRequest(req: Request, res: Response, next: NextFunction) {
  try {
    const input = agentRequestDecisionSchema.parse(req.body || {});
    const result = await agentRequestService.approveAgentRequest(
      req.user!.tenantId, req.params.id, actorFrom(req), input,
    );
    sendSuccess(res, result, 'Request approved');
  } catch (err) { next(err); }
}

export async function rejectRequest(req: Request, res: Response, next: NextFunction) {
  try {
    const input = agentRequestDecisionSchema.parse(req.body || {});
    const result = await agentRequestService.rejectAgentRequest(
      req.user!.tenantId, req.params.id, actorFrom(req), input,
    );
    sendSuccess(res, result, 'Request rejected');
  } catch (err) { next(err); }
}
