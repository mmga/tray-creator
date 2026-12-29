"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/useToast";
import { browserDownloadPort } from "@/lib/download-port";
import { magnetHoleCsv, type MagnetHoleSummary } from "@/lib/magnet-hole-summary";
import { MAGNETIC_CAVITY_SLICE_HINT } from "@/lib/base-hole-config";

interface MagnetHoleSummaryDialogProps {
  summary: MagnetHoleSummary;
  onClose: () => void;
  returnFocus: () => void;
}

export function MagnetHoleSummaryDialog({ summary, onClose, returnFocus }: MagnetHoleSummaryDialogProps) {
  const { toast } = useToast();
  const { rows, slotCount, holesPerSlot } = summary;
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const subject = slotCount === null ? "1 个底盘"
    : slotCount === 0 && total > 0 ? "1 块底板，无托盘槽位" : `${slotCount} 个托盘槽位`;
  const holeType = rows.every(row => row.cavities) ? "磁吸孔"
    : rows.every(row => row.label === rows[0].label) ? rows[0].label : "磁孔";
  const distribution = holesPerSlot === undefined ? "" : `（每槽 ${holesPerSlot} 个）`;

  function download() {
    try {
      const file = new Blob([magnetHoleCsv(rows)], { type: "text/csv;charset=utf-8" });
      browserDownloadPort.downloadBlob(file, "磁孔清单.csv");
    } catch {
      toast("error", "磁孔清单下载失败，请重试");
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent
        className="w-[calc(100%-1.5rem)]"
        onCloseAutoFocus={event => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>磁孔清单</DialogTitle>
          <DialogDescription>
            {total ? `一套模型含 ${subject}，共 ${total} 个${holeType}${distribution}。`
              : `${subject}。当前方案没有启用的磁孔。`}
          </DialogDescription>
        </DialogHeader>
        {total > 0 && (
          <div className="space-y-3 px-3 py-4 sm:px-6">
            <table className="w-full table-fixed text-right text-xs tabular-nums">
              <caption className="sr-only">磁孔规格与数量，尺寸单位为毫米</caption>
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="w-[40%] pb-2 text-left">孔型或磁片</th>
                  <th scope="col" className="pb-2">孔径</th>
                  <th scope="col" className="pb-2">孔深</th>
                  <th scope="col" className="pb-2">数量</th>
                </tr>
              </thead>
              {rows.map(({ label, diameter, depth, count, perStep, cavities }) => (
                <tbody key={`${label}-${diameter}-${depth}`} className="border-t border-[#3d372e] font-mono">
                  <tr>
                    <th scope="row" className="py-2.5 text-left font-normal">{label}</th>
                    <td className="break-all">{diameter}</td>
                    <td className="break-all">{depth}</td>
                    <td className="font-semibold text-primary">{count}</td>
                  </tr>
                  {cavities?.map(({ step, bottom, top, count }) => (
                    <tr key={`${step}-${bottom}-${top}`}>
                      <td colSpan={4} className="pb-2 text-left text-[11px] text-muted-foreground">
                        {step !== undefined && `第 ${step + 1} 阶 · `}腔底 {bottom} mm · 腔顶 {top} mm · {count} 个
                      </td>
                    </tr>
                  ))}
                  {!cavities && perStep.length > 0 && (
                    <tr>
                      <td colSpan={4} className="pb-2 text-left text-[11px] text-muted-foreground">
                        <div className="grid grid-cols-2 gap-1 sm:flex sm:justify-between">
                          {perStep.map((n, i) => <span key={i}>第 {i + 1} 阶 {n} 个</span>)}
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              ))}
            </table>
            {rows.some(row => row.cavities) && (
              <p className="text-xs leading-relaxed text-[#e3c774]">
                {MAGNETIC_CAVITY_SLICE_HINT} 高度从整件底面算起，收纳托盘按单件计算。分件或翻面后请重新核对。
              </p>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              孔径和孔深均为设计尺寸（mm）。
              {rows.some(row => !row.cavities) && "层高会影响孔深，请在切片预览中逐层核对盲孔深度。"}
              请按磁片标称规格或试装结果选购磁铁。
            </p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>关闭清单</Button>
          {total > 0 && <Button onClick={download}><Download />下载 CSV</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
