import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool';
import { ah, requireRole } from '../http/context';

export const domainRouter = Router();

/** Route progress for supervisors: read / estimated / flagged / missing per route for a period. */
domainRouter.get(
  '/reports/route-progress',
  requireRole('SUPERVISOR', 'BILLING'),
  ah(async (req, res) => {
    const { period } = z.object({ period: z.string().regex(/^\d{4}-\d{2}$/) }).parse(req.query);
    const rows = await pool.query(
      `SELECT s.route_code,
              COUNT(*) AS service_points,
              CAST(COALESCE(SUM(m.id IS NOT NULL AND m.read_type = 'ACTUAL'), 0) AS SIGNED) AS actual,
              CAST(COALESCE(SUM(m.read_type = 'ESTIMATED'), 0) AS SIGNED) AS estimated,
              CAST(COALESCE(SUM(m.review_status = 'PENDING'), 0) AS SIGNED) AS pending_review,
              CAST(COALESCE(SUM(m.id IS NULL), 0) AS SIGNED) AS missing
       FROM service_points s LEFT JOIN meter_readings m ON m.service_point_id = s.id AND m.period = ?
       WHERE s.status = 'ACTIVE' GROUP BY s.route_code ORDER BY s.route_code`,
      [period],
    );
    res.json({ period, routes: rows });
  }),
);

/** Aged receivables by bucket (0-30, 31-60, 61-90, 90+ days past due). */
domainRouter.get(
  '/reports/aged-debt',
  requireRole('SUPERVISOR', 'BILLING'),
  ah(async (_req, res) => {
    const rows = await pool.query(
      `SELECT currency,
         CAST(SUM(IF(DATEDIFF(CURDATE(), due_date) <= 30, bal, 0)) AS SIGNED) AS d0_30,
         CAST(SUM(IF(DATEDIFF(CURDATE(), due_date) BETWEEN 31 AND 60, bal, 0)) AS SIGNED) AS d31_60,
         CAST(SUM(IF(DATEDIFF(CURDATE(), due_date) BETWEEN 61 AND 90, bal, 0)) AS SIGNED) AS d61_90,
         CAST(SUM(IF(DATEDIFF(CURDATE(), due_date) > 90, bal, 0)) AS SIGNED) AS d90_plus
       FROM (SELECT currency, due_date, current_charges + arrears - amount_paid AS bal FROM bills WHERE bill_status IN ('OPEN', 'PARTIAL')) t
       GROUP BY currency`,
    );
    res.json({ buckets: rows });
  }),
);
