"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/useToast";
import { browserDownloadPort } from "@/lib/download-port";
import { magnetHoleCsv, type MagnetHoleRow } from "@/lib/magnet-hole-summary";

interface MagnetHoleSummaryDialogProps {
  rows: MagnetHoleRow[];
  onClose: () => void;
  returnFocus: () => void;
}

export function MagnetHoleSummaryDialog({ rows, onClose, returnFocus }: MagnetHoleSummaryDialogProps) {
  const { toast } = useToast();
  const total = rows.reduce((sum, row) => sum + row.count, 0);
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
            {total ? `按已应用参数统计一套完整模型，共 ${total} 个孔。` : "当前方案没有启用的磁孔。"}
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
              {rows.map(({ label, diameter, depth, count, perStep }) => (
                <tbody key={`${label}-${diameter}-${depth}`} className="border-t border-[#3d372e] font-mono">
                  <tr>
                    <th scope="row" className="py-2.5 text-left font-normal">{label}</th>
                    <td className="break-all">{diameter}</td>
                    <td className="break-all">{depth}</td>
                    <td className="font-semibold text-primary">{count}</td>
                  </tr>
                  {perStep.length > 0 && (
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
            <p className="text-xs leading-relaxed text-muted-foreground">
              孔径和孔深均为设计尺寸（mm）。请按磁片标称规格或试装结果选购磁铁。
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
