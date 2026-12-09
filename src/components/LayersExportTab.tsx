import React from 'react';
import { Download, Image as ImageIcon, FileText } from 'lucide-react';
import type { LayerVisibility, ViewMode } from '../types/kiseki';

interface LayersExportTabProps {
  layers: LayerVisibility;
  onChangeLayers: (next: LayerVisibility) => void;
  projectTitle: string;
  onChangeProjectTitle: (title: string) => void;
  viewMode: ViewMode;
  onExportPdf: () => void;
  onExportPng: () => void;
  onExport3dPng?: () => void;
  onExportDxf: () => void;
}

export const LayersExportTab: React.FC<LayersExportTabProps> = ({
  layers,
  onChangeLayers,
  projectTitle,
  onChangeProjectTitle,
  viewMode,
  onExportPdf,
  onExportPng,
  onExport3dPng,
  onExportDxf,
}) => {
  const toggleLayer = (key: keyof LayerVisibility) => {
    onChangeLayers({
      ...layers,
      [key]: !layers[key],
    });
  };

  const layerItems: Array<{
    key: keyof LayerVisibility;
    labelJp: string;
    labelVi: string;
    swatch: string;
  }> = [
    {
      key: 'sweptArea',
      labelJp: '掃過領域 (透過 20%)',
      labelVi: 'Vùng quét chiếm dụng thân xe',
      swatch: 'bg-sky-500/30 border border-sky-600',
    },
    {
      key: 'outerBody',
      labelJp: '車体最外軌跡 (実線)',
      labelVi: 'Đường bao ngoài thân xe',
      swatch: 'bg-red-600',
    },
    {
      key: 'tireTracks',
      labelJp: 'タイヤ軌跡 (破線)',
      labelVi: 'Vệt bánh xe trong/ngoài',
      swatch: 'bg-sky-600',
    },
    {
      key: 'gooseneckSwing',
      labelJp: '前部オーバーハング軌跡',
      labelVi: 'Góc quét cổ ngỗng rơ-moóc',
      swatch: 'bg-amber-600',
    },
    {
      key: 'ghostFrames',
      labelJp: '中間車両フレーム',
      labelVi: 'Hình dáng xe giữa các đoạn cua',
      swatch: 'bg-slate-400',
    },
    {
      key: 'waypoints',
      labelJp: '経路・制御点',
      labelVi: 'Đường dẫn & điểm điều khiển',
      swatch: 'bg-emerald-600',
    },
    {
      key: 'obstacles',
      labelJp: '障害物・壁・樹木',
      labelVi: 'Tường bao, công trình & cây xanh',
      swatch: 'bg-emerald-700',
    },
    {
      key: 'cadOverlay',
      labelJp: 'CAD図面 (DXF)',
      labelVi: 'Bản vẽ CAD nhập vào (DXF)',
      swatch: 'bg-sky-700',
    },
    {
      key: 'demoSitePlan',
      labelJp: 'サンプル交差点 (参考)',
      labelVi: 'Bản vẽ ngã tư mẫu (tham khảo)',
      swatch: 'bg-slate-800',
    },
    {
      key: 'grid',
      labelJp: 'CADグリッド線',
      labelVi: 'Lưới tọa độ kỹ thuật',
      swatch: 'bg-slate-300',
    },
  ];

  return (
    <div className="p-4 space-y-5">
      {/* 1. Export Visual Drawing & CAD Section */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold text-slate-900 pb-1.5 border-b border-slate-200">
          図面エクスポート / Xuất hồ sơ bản vẽ
        </h2>

        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-slate-600">
            Tiêu đề bản vẽ (In trên khung tên PDF):
          </span>
          <input
            type="text"
            value={projectTitle}
            onChange={(e) => onChangeProjectTitle(e.target.value)}
            placeholder="車両軌跡図 / BẢN VẼ PHÂN TÍCH QUỸ ĐẠO XE"
            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded bg-white text-slate-900"
          />
        </label>

        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            onClick={onExportPdf}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded transition-colors cursor-pointer"
          >
            <FileText className="w-4 h-4" aria-hidden="true" />
            <span>PDF図面出力 / Xuất bản vẽ trực quan (.PDF A3)</span>
          </button>

          <button
            type="button"
            disabled={viewMode === 'gmap'}
            onClick={onExportPng}
            title={
              viewMode === 'gmap'
                ? 'Chuyển sang 2D CAD hoặc 3D Thực tế để xuất ảnh bản vẽ PNG (không xuất ảnh nền bản đồ Google Maps).'
                : undefined
            }
            className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed rounded transition-colors cursor-pointer"
          >
            <ImageIcon className="w-4 h-4 text-sky-600" aria-hidden="true" />
            <span>
              {viewMode === '3d'
                ? 'Xuất ảnh phối cảnh 3D (.PNG)'
                : viewMode === 'gmap'
                  ? 'Xuất PNG (Chuyển về 2D / 3D CAD)'
                  : 'Xuất ảnh bản vẽ 2D (.PNG)'}
            </span>
          </button>

          {viewMode === 'split' && onExport3dPng && (
            <button
              type="button"
              onClick={onExport3dPng}
              className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer"
            >
              <ImageIcon className="w-4 h-4 text-emerald-600" aria-hidden="true" />
              <span>Xuất ảnh phối cảnh 3D (.PNG)</span>
            </button>
          )}

          <button
            type="button"
            onClick={onExportDxf}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>AutoCAD R12 DXF出力 / Xuất file AutoCAD (.DXF)</span>
          </button>
        </div>

        <p className="text-[11px] text-slate-500 leading-relaxed">
          File .DXF xuất theo chuẩn AutoCAD R12 (AC1009) đầy đủ bảng Layer, Extents và Entities để mở trực tiếp trên AutoCAD, BricsCAD, ZWCAD.
        </p>
      </section>

      {/* 2. Layer Visibility Controls */}
      <section className="space-y-2 pt-2 border-t border-slate-200">
        <h2 className="text-xs font-semibold text-slate-900 pb-1.5 border-b border-slate-200">
          表示レイヤー設定 / Lớp hiển thị (Layers)
        </h2>
        <div className="space-y-1">
          {layerItems.map((item) => (
            <label
              key={item.key}
              className="flex items-center justify-between gap-2.5 py-1 px-2 rounded hover:bg-slate-50 cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <input
                  type="checkbox"
                  checked={layers[item.key]}
                  onChange={() => toggleLayer(item.key)}
                  className="w-4 h-4 accent-sky-600 rounded cursor-pointer shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-800 truncate">{item.labelJp}</div>
                  <div className="text-[11px] text-slate-500 truncate">{item.labelVi}</div>
                </div>
              </div>
              <span className={`w-3.5 h-3.5 rounded-xs shrink-0 ${item.swatch}`} aria-hidden="true" />
            </label>
          ))}
        </div>
      </section>
    </div>
  );
};
