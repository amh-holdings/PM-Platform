// The AHC submittal cover (20260327_SS_AHC_SubmittalCover_TEMPLATE), as a
// component so it can be page one of something else.
//
// Zarina: "How about if when we export to pdf the weekly progress report, the
// cover will automatically appear to the report with the right information and
// Sus number." It was a standalone page you printed and merged by hand. The
// markup is unchanged; it just no longer owns the page it sits on.

import type { CoverSheetData } from "@/lib/submittal-cover-data";
import type { ReviewDecision } from "@/lib/exhibit-s";

const fmt = (iso: string | null | undefined) =>
  iso
    ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
        month: "2-digit", day: "2-digit", year: "numeric", timeZone: "UTC",
      })
    : "";

const box = (on: boolean) => (
  <span className="mr-2 inline-block h-3 w-3 border border-black text-center align-middle text-[9px] leading-[10px]">
    {on ? "X" : ""}
  </span>
);

export function SubmittalCoverSheet({ cover }: { cover: CoverSheetData }) {
  const { items, decided } = cover;
  // Always five lines, so a one-document cover still looks like the form.
  const rows = Math.max(5, items.length);
  const d = (k: ReviewDecision) => decided === k;

  return (
    <div
      className="mx-auto max-w-[816px] bg-white px-14 py-10 text-[12px] text-black shadow print:max-w-none print:px-10 print:py-6 print:shadow-none"
      style={{ fontFamily: "'Times New Roman', Times, serif" }}
    >
      <div className="flex items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/submittal/ahc-logo.png" alt="American Helios Constructors" className="h-[62px] w-auto" />
        <div className="flex-1 pr-24 text-center text-[28px] tracking-wide text-[#1f3864]">SUBMITTAL</div>
      </div>
      <div className="mt-1 text-center">
        <span className="text-[#2f5597]">PROJECT:</span> <span>{cover.projectLabel}</span>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-y-1.5">
        <div className="flex"><span className="w-20 pr-2 text-right">DATE:</span><span>{fmt(cover.date)}</span></div>
        <div className="flex"><span className="w-32 pr-2 text-right">SUBMITTAL #:</span><span className="font-bold">{cover.number}</span></div>
        <div className="flex"><span className="w-20 pr-2 text-right">TO:</span><span>{cover.to}</span></div>
        <div className="flex"><span className="w-32 pr-2 text-right">FROM:</span><span>{cover.from}</span></div>
        <div className="flex"><span className="w-20 pr-2 text-right">SUBJECT:</span><span>{cover.subject}</span></div>
        <div className="flex"><span className="w-32 pr-2 text-right">CC:</span><span>{cover.cc}</span></div>
      </div>

      <table className="mt-5 w-full border border-black">
        <tbody>
          <tr><td colSpan={2} className="border-b-2 border-[#2f5597] py-1 text-center">DOCUMENTS ARE BEING TRANSMITTED TO YOU</td></tr>
          <tr>
            <td className="w-1/2 py-1 pl-24">
              {box(cover.transmittedFor === "approval")}For Approval<br />
              {box(cover.transmittedFor === "signature")}For Signature
            </td>
            <td className="py-1 pl-10">
              {box(cover.transmittedFor === "record")}For Record<br />
              {box(cover.transmittedFor === "other")}Other (Specify):{" "}
              {cover.transmittedFor === "other" ? cover.transmittedOther : ""}
            </td>
          </tr>
        </tbody>
      </table>

      <table className="mt-4 w-full border-collapse border border-black">
        <thead>
          <tr>
            <th className="w-14 border border-black py-1 font-normal">ITEM #</th>
            <th className="border border-black py-1 font-normal">DOCUMENT NAME / DESCRIPTION</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i} className="h-[22px]">
              <td className="border border-black px-1">{items[i] ? i + 1 : ""}</td>
              <td className="border border-black px-2">
                {items[i] ? (
                  <>
                    {items[i].name}
                    {items[i].rev > 0 && <span> (Rev {items[i].rev}{items[i].note ? `: ${items[i].note}` : ""})</span>}
                  </>
                ) : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-4">ADDITIONAL NOTES:</div>
      <div
        className="min-h-[66px] whitespace-pre-wrap border-b border-black leading-[22px]"
        style={{ backgroundImage: "linear-gradient(to bottom, transparent 21px, #000 21px)", backgroundSize: "100% 22px" }}
      >
        {cover.notes}
      </div>

      <div className="mt-4 flex justify-center gap-2">
        <span>REQUESTED RESPONSE DATE:</span>
        <span className="inline-block min-w-[160px] border-b border-black text-center">{fmt(cover.requestedResponseDate)}</span>
      </div>

      <table className="mt-4 w-full border border-black">
        <tbody>
          <tr><td colSpan={2} className="border-b-2 border-[#2f5597] py-1 text-center">APPROVER RESPONSE</td></tr>
          <tr>
            <td className="w-1/2 py-1 pl-24">
              {box(d("approved"))}APPROVED<br />
              {box(d("approved_as_noted"))}APPROVED AS NOTED
            </td>
            <td className="py-1 pl-10">
              {box(d("revise_resubmit"))}REVISE AND RESUBMIT<br />
              {box(d("rejected"))}REJECTED
            </td>
          </tr>
        </tbody>
      </table>

      <table className="mt-4 w-full border-collapse border border-black">
        <thead>
          <tr>
            <th className="w-14 border border-black py-1 font-normal">ITEM #</th>
            <th className="border border-black py-1 font-normal">RESPONSE</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i} className="h-[22px]">
              <td className="border border-black px-1" />
              <td className="border border-black px-2" />
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-5 space-y-2 pr-2 text-right">
        <div>RESPONDENT NAME AND AFFILIATION: <span className="inline-block w-56 border-b border-black" /></div>
        <div>RESPONDENT SIGNATURE: <span className="inline-block w-56 border-b border-black" /></div>
      </div>

      <div className="mt-8 border-t border-black pt-2 text-center text-[#c00000]">
        PLEASE REFERENCE SUBMITTAL NUMBER &amp; DATE IN CORRESPONDENCE. THANK YOU.
      </div>
    </div>
  );
}
