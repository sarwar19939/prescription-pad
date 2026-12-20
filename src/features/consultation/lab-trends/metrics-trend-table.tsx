'use client';

/**
 * Longitudinal Metrics Comparison Table:
 * Groups matching test parameters across different dates for the patient
 * and highlights abnormal values in red.
 */
import { useMemo } from 'react';
import { safeFormatDate } from '@/lib/dateUtils';
import { AlertCircle, TrendingUp } from 'lucide-react';

import type { InvestigationReport } from '@/types/schema';
import { Badge } from '@/components/ui/badge';

interface MetricsTrendTableProps {
  reports: InvestigationReport[];
}

/** Known standard reference thresholds (auto-handles mmol/L vs mg/dL for blood sugar & creatinine) */
const REFERENCE_RANGES: Record<string, { min?: number; max?: number; unit: string }> = {
  hba1c: { max: 6.4, unit: '%' },
  fastingbloodsugar: { min: 3.9, max: 6.1, unit: 'mmol/L' },
  fbs: { min: 3.9, max: 6.1, unit: 'mmol/L' },
  fbg: { min: 3.9, max: 6.1, unit: 'mmol/L' },
  rbs: { min: 3.9, max: 7.8, unit: 'mmol/L' },
  serumcreatinine: { min: 0.6, max: 1.3, unit: 'mg/dL' },
  creatinine: { min: 0.6, max: 1.3, unit: 'mg/dL' },
  hemoglobin: { min: 12.0, max: 17.5, unit: 'g/dL' },
  hb: { min: 12.0, max: 17.5, unit: 'g/dL' },
  totalcholesterol: { max: 200, unit: 'mg/dL' },
  triglycerides: { max: 150, unit: 'mg/dL' },
  ldl: { max: 100, unit: 'mg/dL' },
  hdl: { min: 40, unit: 'mg/dL' },
  sgpt: { max: 50, unit: 'U/L' },
  alt: { max: 50, unit: 'U/L' },
  sgot: { max: 45, unit: 'U/L' },
  ast: { max: 45, unit: 'U/L' },
};

function normalizeKey(str: string): string {
  return str.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function parseNumber(val: string | number): number | null {
  if (typeof val === 'number') return val;
  const match = val.match(/[-+]?[0-9]*\.?[0-9]+/);
  return match ? parseFloat(match[0]) : null;
}

export function MetricsTrendTable({ reports }: MetricsTrendTableProps) {
  // Sort reports chronologically (oldest to newest)
  const sortedReports = useMemo(() => {
    return [...reports].sort((a, b) => a.report_date.localeCompare(b.report_date));
  }, [reports]);

  // Aggregate all unique metrics
  const { allMetrics, metricMap } = useMemo(() => {
    const names = new Set<string>();
    const map = new Map<string, Record<string, { value: string | number; isAbnormal: boolean }>>();

    for (const report of sortedReports) {
      const flags = (report.abnormality_flags || []).map((f) => f.toLowerCase());
      for (const [key, val] of Object.entries(report.extracted_metrics || {})) {
        names.add(key);
        const normKey = normalizeKey(key);
        const ref = REFERENCE_RANGES[normKey];
        const rawStr = String(val);

        let isAbnormal = false;
        // Exact word-boundary check so "Elevated HbA1c" never flags normal "Hb"!
        const keyWordRe = new RegExp(`\\b${key.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (flags.some((f) => keyWordRe.test(f) && /high|low|elevated|reduced|abnormal|positive/i.test(f))) {
          isAbnormal = true;
        }

        // Unit-aware numeric thresholds (convert mg/dL sugar to mmol/L before comparing)
        if (ref) {
          let num = parseNumber(val);
          if (num !== null) {
            if (['fbs', 'fbg', 'rbs', 'fastingbloodsugar'].includes(normKey) && (/mg/i.test(rawStr) || num > 40)) {
              num = num / 18;
            }
            if (ref.max !== undefined && num > ref.max) isAbnormal = true;
            if (ref.min !== undefined && num < ref.min) isAbnormal = true;
          }
        }

        if (!map.has(key)) map.set(key, {});
        map.get(key)![report.id] = { value: val, isAbnormal };
      }
    }

    return { allMetrics: Array.from(names), metricMap: map };
  }, [sortedReports]);

  if (reports.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center text-sm text-neutral-500">
        <TrendingUp className="mb-2 h-8 w-8 text-neutral-300" />
        <p>No lab records recorded yet.</p>
        <p className="text-xs text-neutral-400">Upload or manually enter lab results to see trends over time.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
          Longitudinal Parameter Comparison
        </span>
        <span className="flex items-center gap-1.5 text-xs text-rose-600 font-semibold bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200">
          <AlertCircle className="h-3.5 w-3.5 text-rose-600" /> Rose highlight indicates out-of-range value
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200/80 bg-white shadow-xs">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50">
              <th className="sticky left-0 z-10 border-r border-slate-200 bg-slate-50 px-4 py-3 font-semibold text-slate-700">
                Test Parameter
              </th>
              {sortedReports.map((r) => (
                <th key={r.id} className="min-w-[140px] px-4 py-3 font-medium text-slate-600">
                  <div className="font-bold text-slate-900 text-sm">
                    {safeFormatDate(r.report_date, 'dd MMM yyyy', r.report_date)}
                  </div>
                  <div className="truncate text-xs text-slate-500 font-medium mt-0.5">
                    {r.test_name}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {allMetrics.map((metric) => {
              const rowData = metricMap.get(metric) || {};
              return (
                <tr key={metric} className="hover:bg-slate-50/50 transition-colors">
                  <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-4 py-3 font-semibold text-slate-800">
                    {metric}
                  </td>
                  {sortedReports.map((r) => {
                    const cell = rowData[r.id];
                    if (!cell) {
                      return (
                        <td key={r.id} className="px-4 py-3 text-slate-300 font-mono">
                          —
                        </td>
                      );
                    }
                    return (
                      <td key={r.id} className="px-4 py-3">
                        {cell.isAbnormal ? (
                          <Badge variant="destructive" className="font-mono text-sm font-bold bg-rose-50 border border-rose-300 text-rose-700 px-2.5 py-1 rounded-lg">
                            {String(cell.value)}
                          </Badge>
                        ) : (
                          <span className="font-mono text-sm font-bold text-slate-800">
                            {String(cell.value)}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
