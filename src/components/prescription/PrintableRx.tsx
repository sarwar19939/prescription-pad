'use client';

/**
 * PrintableRx — dedicated @media print sheet: traditional single-page
 * medical prescription with full color support and custom branding.
 * Supports:
 * - 7 Rich Color Themes (Teal, Navy, Emerald, Purple, Maroon, Charcoal, Minimal).
 * - Full color logos and watermarks without forced grayscale.
 * - Degree paragraph wrapping for multi-qualification physicians.
 * - Dynamic column width ratios (25/75, 30/70, 35/65, 40/60).
 * - Clean O/E: ONLY physician manual examination is printed; AI notes are excluded.
 */
import { safeFormatDate, toDateKey } from '@/lib/dateUtils';
import {
  formatSubcontinentRxLine,
  stripAiGeneratedFindings,
} from '@/lib/prescriptionFormatters';
import { getColumnGridClass, getPadTheme, getPaperDimensions } from '@/lib/prescriptionTheme';
import type { Encounter, InvestigationReport, Patient, PrescriptionItem, Tenant } from '@/types/schema';
import { PrintableRxHeader } from './PrintableRxHeader';
import { RxWatermark } from './RxWatermark';

interface PrintableRxProps {
  tenant: Tenant;
  patient: Patient;
  encounter: Encounter;
  items: PrescriptionItem[];
  reports: InvestigationReport[];
}

const VITAL_LABELS: Array<[keyof Encounter['vitals'], string]> = [
  ['bp', 'BP'], ['pulse', 'Pulse'], ['temp', 'Temp'], ['weight', 'Wt'], ['spo2', 'SpO₂'], ['fbs', 'FBS'], ['rbs', 'RBS'],
];

export function PrintableRx({ tenant, patient, encounter, items, reports }: PrintableRxProps) {
  const paper = getPaperDimensions(
    tenant.paper_size_preset,
    tenant.custom_paper_width_mm,
    tenant.custom_paper_height_mm
  );
  const isCompactPaper = paper.widthMm < 180;
  const preprintedHeader = tenant.hide_header_for_print === true;
  const preprintedFooter = tenant.hide_footer_for_print === true;

  const topPad = preprintedHeader ? (tenant.print_margin_top_mm ?? 45) : (isCompactPaper ? 4 : 5);
  const bottomPad = preprintedFooter ? (tenant.print_margin_bottom_mm ?? 25) : (isCompactPaper ? 4 : 6);

  // Left & Right margin calibration (Subcontinent medical prescription standard):
  // Safe margins prevent edge clipping on physical laser/inkjet printers and ensure visual balance.
  const defaultHorizontalMargin = isCompactPaper ? 8 : 14;
  const leftPad = tenant.print_margin_left_mm ?? defaultHorizontalMargin;
  // If right margin is not explicitly configured or was set to old tiny default (<= 8mm),
  // automatically equalize with left margin (up to 15mm) to guarantee clean, beautiful margins.
  const rightPad =
    tenant.print_margin_right_mm != null && tenant.print_margin_right_mm > 8
      ? tenant.print_margin_right_mm
      : tenant.print_margin_right_mm != null && tenant.print_margin_right_mm === 0
      ? 0
      : (tenant.print_margin_left_mm ? Math.min(tenant.print_margin_left_mm, 15) : defaultHorizontalMargin);

  const specialNotes = tenant.special_notes;
  const isMonochrome = tenant.print_color_mode === 'monochrome';
  const theme = getPadTheme(tenant.pad_layout_style);
  const gridClass = getColumnGridClass(tenant.column_ratio);

  // Dynamic Prescription Font Scaling (সিস্টেমের ফন্ট সাইজ কাস্টমাইজেশন)
  const fontSizeSetting = tenant.pad_font_size || 'standard';
  const baseFontSizeClass =
    fontSizeSetting === 'compact'
      ? (isCompactPaper ? 'text-[9.5px]' : 'text-[10px]')
      : fontSizeSetting === 'large'
      ? (isCompactPaper ? 'text-[12px]' : 'text-[13px]')
      : fontSizeSetting === 'xl'
      ? (isCompactPaper ? 'text-[13px]' : 'text-[14.5px]')
      : (isCompactPaper ? 'text-[11px]' : 'text-[12px]');

  const medTitleSizeClass =
    fontSizeSetting === 'compact'
      ? 'text-[11px]'
      : fontSizeSetting === 'large'
      ? 'text-[14px]'
      : fontSizeSetting === 'xl'
      ? 'text-[16px]'
      : 'text-[13px]';

  const medDetailSizeClass =
    fontSizeSetting === 'compact'
      ? 'text-[10px]'
      : fontSizeSetting === 'large'
      ? 'text-[12.5px]'
      : fontSizeSetting === 'xl'
      ? 'text-[14px]'
      : 'text-[11.5px]';

  const headingSizeClass =
    fontSizeSetting === 'compact'
      ? 'text-[10px]'
      : fontSizeSetting === 'large'
      ? 'text-[12.5px]'
      : fontSizeSetting === 'xl'
      ? 'text-[13.5px]'
      : 'text-[11px]';

  const manualOe = stripAiGeneratedFindings(encounter.clinical_findings);

  return (
    <>
      {/* Precision Dynamic Print Page Calibration */}
      <style>{`
        @media print {
          @page {
            size: ${paper.cssSize} portrait;
            margin: 0;
          }
          html, body, main {
            width: ${paper.widthMm}mm !important;
            height: ${paper.heightMm}mm !important;
            max-height: ${paper.heightMm}mm !important;
          }
          .print-sheet {
            width: ${paper.widthMm}mm !important;
            max-width: ${paper.widthMm}mm !important;
            height: ${paper.heightMm}mm !important;
            max-height: ${paper.heightMm}mm !important;
          }
        }
      `}</style>

      <div
        className={`print-sheet relative flex flex-col justify-between box-border bg-white text-slate-900 overflow-hidden ${
          isMonochrome ? 'monochrome-print' : ''
        }`}
        style={{
          width: `${paper.widthMm}mm`,
          height: `${paper.heightMm}mm`,
          maxHeight: `${paper.heightMm}mm`,
          paddingTop: `${topPad}mm`,
          paddingBottom: `${bottomPad}mm`,
          paddingLeft: `${leftPad}mm`,
          paddingRight: `${rightPad}mm`,
        }}
      >
      {/* Watermark (জলছাপ) Layers for Full Page or Center Placements */}
      <RxWatermark tenant={tenant} theme={theme} targetPlacement="full_page" />
      <RxWatermark tenant={tenant} theme={theme} targetPlacement="center" />

      {/* Header and Patient Bar Component */}
      <PrintableRxHeader tenant={tenant} patient={patient} encounter={encounter} theme={theme} />

      {/* Two Columns Layout (Width Controlled by Column Ratio & Dynamic Font Size) */}
      <div className={`relative z-10 mt-2 grid ${gridClass} gap-2.5 ${baseFontSizeClass} leading-relaxed flex-1 min-h-0 overflow-hidden`}>
        {/* Left Column: Assessment (C/C, O/E, Vitals, History, Dx, Ix) */}
        <div className={`relative border-r border-dashed ${theme.dividerClass} pr-2.5 flex flex-col justify-between overflow-hidden`}>
          {/* Watermark specifically placed on Clinical Side */}
          <RxWatermark tenant={tenant} theme={theme} targetPlacement="clinical_side" isColumnScope />

          <div className="space-y-1.5 overflow-hidden">
            <PrintList heading="C/C" values={encounter.chief_complaints} theme={theme} headingClass={headingSizeClass} />

            {((encounter.drug_history && encounter.drug_history.length > 0) || (patient.drug_history && patient.drug_history.length > 0)) && (
              <div className="mb-1.5">
                <div className={`font-bold ${theme.accentColorClass} ${headingSizeClass}`}>Drug History</div>
                <ul className="list-disc pl-4 text-slate-800">
                  {(encounter.drug_history || patient.drug_history || []).map((dh) => <li key={dh}>{dh}</li>)}
                </ul>
              </div>
            )}

            {VITAL_LABELS.some(([k]) => k !== 'weight' && encounter.vitals?.[k]) && (
              <PrintList heading="Vitals" theme={theme} headingClass={headingSizeClass}>
                {VITAL_LABELS.filter(([k]) => k !== 'weight' && encounter.vitals?.[k]).map(([k, label]) => (
                  <div key={k}>{label}: <strong>{encounter.vitals[k]}</strong></div>
                ))}
              </PrintList>
            )}

            {(patient.chronic_conditions?.length > 0 || patient.allergies?.length > 0 || patient.medical_surgical_history) && (
              <div className="mb-1">
                <div className={`font-bold ${theme.accentColorClass} ${headingSizeClass}`}>H/O</div>
                {patient.chronic_conditions?.length > 0 && <div>• Illness: {patient.chronic_conditions.join(', ')}</div>}
                {patient.allergies?.length > 0 && <div className="font-bold text-rose-700">• Allergy: {patient.allergies.join(', ')}</div>}
                {patient.medical_surgical_history && <div>• Notes: {patient.medical_surgical_history}</div>}
              </div>
            )}

            {manualOe && (
              <div className="mb-1">
                <div className={`font-bold ${theme.accentColorClass} ${headingSizeClass}`}>O/E</div>
                <p className="whitespace-pre-line text-slate-800">{manualOe}</p>
              </div>
            )}

            {reports.length > 0 && (
              <PrintList heading="Ix" theme={theme} headingClass={headingSizeClass}>
                {reports.map((r) => {
                  const entries = Object.entries(r.extracted_metrics || {}).filter(([, v]) => String(v || '').trim() !== '');
                  const val = entries.slice(0, 2).map(([k, v]) => (k === 'Result' ? String(v) : `${k}: ${v}`)).join(', ');
                  return (
                    <div key={r.id}>
                      • {r.test_name}{val ? ` — ${val}` : ''}{r.abnormality_flags.length > 0 ? ` (${r.abnormality_flags.join(', ')})` : ''}
                    </div>
                  );
                })}
              </PrintList>
            )}

            <PrintList heading="Dx" values={encounter.diagnosis} theme={theme} headingClass={headingSizeClass} />
          </div>
        </div>

        {/* Right Column: ℞, Items, Space for Manual Rx, Advice, Space for Manual Advice, Signature */}
        <div className="relative flex flex-col justify-between h-full min-h-0 pl-1 pr-1 overflow-hidden">
          {/* Watermark specifically placed on Rx / Medicine Side */}
          <RxWatermark tenant={tenant} theme={theme} targetPlacement="rx_side" isColumnScope />
          {/* Top section: ℞ Symbol & Prescribed Medicines */}
          <div>
            <div className={`mb-1.5 font-serif text-3xl font-bold leading-none ${theme.rxColorClass}`}>℞</div>
            <ol className="mb-3 flex flex-col gap-2.5">
              {items.map((item, i) => {
                const { title, dosageDetails, taperingLines } = formatSubcontinentRxLine(item);
                return (
                  <li key={item.id} className="break-words">
                    <div className="flex flex-wrap items-baseline gap-1">
                      <span className={`font-bold ${medTitleSizeClass} ${theme.titleColorClass}`}>
                        {i + 1}. {title}
                      </span>
                    </div>
                    {taperingLines && taperingLines.length > 0 ? (
                      <div className="ml-3 mt-0.5 flex flex-col gap-0.5">
                        {taperingLines.map((line, lIdx) => (
                          <div key={lIdx} className={`${medDetailSizeClass} font-semibold text-slate-800`}>{line}</div>
                        ))}
                      </div>
                    ) : (
                      dosageDetails && (
                        <div className={`ml-3 ${medDetailSizeClass} font-semibold text-slate-800`}>{dosageDetails}</div>
                      )
                    )}
                  </li>
                );
              })}
              {items.length === 0 && <li className="text-neutral-400 italic">(No medicines prescribed)</li>}
            </ol>
          </div>

          {/* Flexible breathing room between medicines and advice */}
          <div className="flex-1 min-h-[14px]" aria-hidden="true" />

          {/* Bottom section: Advice & Follow-up, Manual Advice space, and Signature */}
          <div className="mt-auto">
            {encounter.advice.length > 0 && (
              <div className="mb-1.5 pt-1.5 border-t border-slate-200">
                <div className={`font-bold mb-0.5 ${theme.accentColorClass} ${headingSizeClass}`}>Advice:</div>
                <ul className="list-disc pl-4 space-y-0.5 text-slate-800">
                  {encounter.advice.map((a) => <li key={a} className="leading-snug">{a}</li>)}
                </ul>
              </div>
            )}

            {(encounter.follow_up_text || encounter.follow_up_date) && (
              <div className={`mb-1.5 ${baseFontSizeClass} font-bold text-neutral-900 border-l-2 ${theme.borderClass} pl-2 py-0.5 bg-slate-50 rounded-r`}>
                Follow-up:{' '}
                {encounter.follow_up_text || safeFormatDate(encounter.follow_up_date, 'dd/MM/yyyy')}
                {encounter.follow_up_text && encounter.follow_up_date && !encounter.follow_up_text.includes(toDateKey(encounter.follow_up_date)) && (
                  <span className="font-normal text-[10px] text-neutral-600 ml-1">
                    ({safeFormatDate(encounter.follow_up_date, 'dd/MM/yyyy')})
                  </span>
                )}
              </div>
            )}

            {/* Blank room right above signature for doctor to write note by hand */}
            <div className="min-h-[8px]" aria-hidden="true" />

            {/* Footer Notes (Hidden if pre-printed footer stationery is enabled) */}
            {!preprintedFooter && specialNotes && (
              <div className="mb-2 pt-1 border-t border-dotted border-neutral-300 text-[10px] text-neutral-600 italic">
                * {specialNotes}
              </div>
            )}

            {/* Doctor Signature Block — Elevated ~1 to 1.5 inches (~28-35mm / pb-10) above page bottom edge */}
            {!preprintedFooter ? (
              <div className="pt-2 pb-10 flex justify-end text-right">
                <div className={`w-52 border-t-2 ${theme.borderClass} pt-1.5 text-center`}>
                  <div className={`text-[13px] font-bold ${theme.titleColorClass}`}>{tenant.doctor_name}</div>
                  <div className="text-[10px] text-neutral-700 font-medium">
                    {tenant.specialty || tenant.degrees || 'চিকিৎসক'}
                  </div>
                </div>
              </div>
            ) : (
              <div className="min-h-[10px]" aria-hidden="true" />
            )}
          </div>
        </div>
      </div>
    </div>
  </>
  );
}

function PrintList({
  heading,
  values,
  theme,
  headingClass = '',
  children,
}: {
  heading: string;
  values?: string[];
  theme: ReturnType<typeof getPadTheme>;
  headingClass?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-2">
      <div className={`font-bold mb-0.5 ${theme.accentColorClass} ${headingClass}`}>{heading}</div>
      {children ?? (values && values.length > 0 ? (
        <ul className="list-disc pl-4 text-slate-800 space-y-0.5">
          {values.map((v) => <li key={v} className="leading-snug">{v}</li>)}
        </ul>
      ) : (
        <div className="text-neutral-400">—</div>
      ))}
    </div>
  );
}
