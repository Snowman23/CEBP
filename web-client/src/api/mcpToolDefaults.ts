import type { McpToolDefinition } from '../types/cebp';

export const MOCK_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'get_transit_anomalies',
    description:
      '[READ TOOL] Fetch recent public transit delays, vehicle bunching, and speed anomalies from Analytics Results Service',
    inputSchema: {
      type: 'object',
      properties: {
        source: {
          type: 'string',
          enum: ['TFNSW', 'TFL', 'HSL', 'MTA'],
          description: 'Optional: TFNSW, TFL, HSL, MTA'
        },
        severity: {
          type: 'string',
          enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
          description: 'Optional: LOW, MEDIUM, HIGH, CRITICAL'
        },
        since_minutes: { type: 'integer', description: 'Lookback window in minutes (default 30)' }
      }
    }
  },
  {
    name: 'get_route_performance',
    description:
      '[READ TOOL] Fetch detailed punctuality, mean/p95 delay, vehicle count, and health status for a specific route',
    inputSchema: {
      type: 'object',
      required: ['source', 'route_id'],
      properties: {
        source: {
          type: 'string',
          enum: ['TFNSW', 'TFL', 'HSL', 'MTA'],
          description: 'TFNSW, TFL, HSL, or MTA'
        },
        route_id: { type: 'string', description: 'e.g., T1, Central, TRAM-4, A' }
      }
    }
  },
  {
    name: 'get_worker_cluster_status',
    description:
      '[READ TOOL] Fetch active/dead workers, waiting task queue depth, p50/p95/p99 latency, and throughput from Worker Manager',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'list_failed_analytical_jobs',
    description:
      '[READ TOOL] List failed/DLQ analytical jobs with error reasons and attempt counts from Worker Manager',
    inputSchema: {
      type: 'object',
      properties: {
        since_minutes: { type: 'integer', description: 'Lookback window in minutes' },
        include_replayed: { type: 'boolean', description: 'Include already-replayed jobs (default true)' }
      }
    }
  },
  {
    name: 'propose_worker_scaling',
    description:
      '[PROPOSE CHANGE TOOL] Propose scaling the Analysis Worker pool up or down based on queue lag or p95 latency',
    inputSchema: {
      type: 'object',
      required: ['target_workers', 'reason'],
      properties: {
        target_workers: { type: 'integer', description: 'Target number of virtual workers (1..8)' },
        reason: { type: 'string', description: 'Justification citing queue depth or latency' },
        urgency: {
          type: 'string',
          enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
          description: 'Optional urgency: LOW, MEDIUM, HIGH, CRITICAL'
        },
        source: {
          type: 'string',
          enum: ['TFNSW', 'TFL', 'HSL', 'MTA'],
          description: 'Optional transit source scope (omit for cluster-wide scaling)'
        }
      }
    }
  },
  {
    name: 'propose_failed_jobs_replay',
    description: '[PROPOSE CHANGE TOOL] Propose replaying failed analytical jobs from the Dead-Letter Queue',
    inputSchema: {
      type: 'object',
      required: ['job_ids', 'reason'],
      properties: {
        job_ids: { type: 'array', description: 'Comma-separated or JSON array of DLQ job IDs' },
        reason: { type: 'string', description: 'Operational reason for replay' }
      }
    }
  },
  {
    name: 'propose_transit_mitigation',
    description:
      '[PROPOSE CHANGE TOOL] Propose an operational transit mitigation (headway hold or express dispatch on delayed routes)',
    inputSchema: {
      type: 'object',
      required: ['source', 'route_id', 'recommended_action', 'reason'],
      properties: {
        source: {
          type: 'string',
          enum: ['TFNSW', 'TFL', 'HSL', 'MTA'],
          description: 'TFNSW, TFL, HSL, or MTA'
        },
        route_id: { type: 'string', description: 'Affected route identifier (e.g., T1, Central, TRAM-4, A)' },
        issue_type: { type: 'string', description: 'Optional anomaly/issue type (e.g., SEVERE_DELAY, VEHICLE_BUNCHING)' },
        recommended_action: { type: 'string', description: 'Mitigation measure to apply' },
        reason: { type: 'string', description: 'Observed delay or bunching evidence' }
      }
    }
  }
];
