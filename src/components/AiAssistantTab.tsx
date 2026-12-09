import React, { useRef, useState } from 'react';
import {
  Upload,
  Send,
  FileText,
  X,
  Loader2,
  CheckCircle2,
  AlertCircle,
  BookmarkPlus,
  Check,
  RotateCcw,
} from 'lucide-react';
import type { ChatMessage, VehicleSpecs } from '../types/kiseki';

interface AiAssistantTabProps {
  specs: VehicleSpecs;
  messages: ChatMessage[];
  onAddMessage: (msg: ChatMessage) => void;
  onApplySpecs: (nextSpecs: VehicleSpecs) => void;
  onSaveToLibrary?: (vehicle: VehicleSpecs) => VehicleSpecs;
}

const QUICK_PROMPTS = [
  'Nhập thông số cho rơ-moóc dài 16090mm, rộng 2990mm, 4 trục sau',
  'Cấu hình xe đầu kéo container 40ft dài 12192mm, rộng 2490mm',
  'Chuyển sang xe tải 4 tấn thùng tiêu chuẩn, bánh xe quay R_min 6400mm',
];

export const AiAssistantTab: React.FC<AiAssistantTabProps> = ({
  specs,
  messages,
  onAddMessage,
  onApplySpecs,
  onSaveToLibrary,
}) => {
  const [inputText, setInputText] = useState('');
  const [attachedFile, setAttachedFile] = useState<{
    fileName: string;
    mimeType: string;
    base64: string;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [savedMsgIds, setSavedMsgIds] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validTypes = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
    if (!validTypes.includes(file.type)) {
      onAddMessage({
        id: `err-${Date.now()}`,
        role: 'error',
        text: 'Chỉ hỗ trợ file ảnh PNG, JPG, WebP hoặc PDF (仕様書/車検証).',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setAttachedFile({
        fileName: file.name,
        mimeType: file.type,
        base64,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmit = async (customText?: string) => {
    const msgText = (customText ?? inputText).trim();
    if (!msgText && !attachedFile) return;
    if (isLoading) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: msgText || 'Trích xuất thông số kỹ thuật từ tài liệu đính kèm / 添付仕様書から諸元を抽出',
      fileName: attachedFile?.fileName,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    onAddMessage(userMsg);
    const filePayload = attachedFile;
    if (!customText) setInputText('');
    setAttachedFile(null);
    setIsLoading(true);

    try {
      const res = await fetch('/api/ai/extract-specs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: msgText,
          fileData: filePayload
            ? {
                mimeType: filePayload.mimeType,
                base64: filePayload.base64,
                fileName: filePayload.fileName,
              }
            : undefined,
          currentSpecs: specs,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      let appliedName: string | undefined;
      let extractedVehicle: VehicleSpecs | undefined;
      if (data.shouldUpdateSpecs && data.specs) {
        const extracted = data.specs;
        const validStyles = ['cargo', 'container', 'lowbed', 'crane'] as const;
        const bodyStyle = validStyles.includes(extracted.bodyStyle)
          ? extracted.bodyStyle
          : undefined;
        const nextSpecs: VehicleSpecs = {
          id: `ai-${Date.now()}`,
          name: String(extracted.name || specs.name),
          nameVi: String(extracted.name || specs.nameVi),
          vehicleType: extracted.vehicleType === 'rigid' ? 'rigid' : 'tractor-trailer',
          bodyStyle,
          tractorWheelbase: Number(extracted.tractorWheelbase) || specs.tractorWheelbase,
          tractorWidth: Number(extracted.tractorWidth) || specs.tractorWidth,
          tractorFrontOverhang: Number(extracted.tractorFrontOverhang) || specs.tractorFrontOverhang,
          tractorRearOverhang: Number(extracted.tractorRearOverhang) || specs.tractorRearOverhang,
          couplerOffset: Number(extracted.couplerOffset) ?? specs.couplerOffset,
          minTurnRadius: Number(extracted.minTurnRadius) || specs.minTurnRadius,
          trailerLength: Number(extracted.trailerLength) || 0,
          trailerWidth: Number(extracted.trailerWidth) || 0,
          kingpinToRear: Number(extracted.kingpinToRear) || 0,
          trailerFrontOverhang: Number(extracted.trailerFrontOverhang) || 0,
          trailerAxleCount: Number(extracted.trailerAxleCount) || 0,
        };
        onApplySpecs(nextSpecs);
        appliedName = nextSpecs.name;
        extractedVehicle = nextSpecs;
      }

      onAddMessage({
        id: `ai-${Date.now()}`,
        role: 'assistant',
        text: data.reply || 'Đã cập nhật thông số xe thành công. / 車両諸元を更新しました。',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        appliedSpecsName: appliedName,
        extractedSpecs: extractedVehicle,
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Lỗi kết nối Gemini API';
      onAddMessage({
        id: `err-${Date.now()}`,
        role: 'error',
        text: errMsg,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Upload Spec Sheet Box */}
      <div className="p-4 border-b border-slate-200 bg-slate-50/70 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-900">
            仕様書・URL AI解析 / Đọc thông số xe & link
          </h2>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,application/pdf"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Upload specification image or PDF"
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full py-2.5 px-3 border border-dashed border-slate-300 hover:border-sky-600 bg-white rounded flex items-center justify-center gap-2 text-xs text-slate-700 hover:text-sky-700 transition-colors cursor-pointer"
        >
          <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Tải ảnh / PDF thông số (仕様書・車検証)</span>
        </button>

        {attachedFile && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-sky-50 border border-sky-200 rounded text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-3.5 h-3.5 text-sky-600 shrink-0" aria-hidden="true" />
              <span className="truncate font-medium text-slate-800">{attachedFile.fileName}</span>
            </div>
            <button
              type="button"
              onClick={() => setAttachedFile(null)}
              aria-label="Xóa tệp đính kèm"
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Chat Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`text-xs leading-relaxed p-3 rounded border ${
              m.role === 'user'
                ? 'bg-sky-50/70 border-sky-200 text-slate-900 ml-4'
                : m.role === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-white border-slate-200 text-slate-800 mr-2'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mb-1">
              <span className="font-semibold text-slate-700">
                {m.role === 'user'
                  ? 'Kỹ sư / ユーザー'
                  : m.role === 'error'
                  ? 'Lỗi / エラー'
                  : 'AI Kiseki-zu'}
              </span>
              <span className="font-mono tabular-nums">{m.timestamp}</span>
            </div>

            {m.fileName && (
              <div className="text-[11px] font-mono text-sky-700 mb-1 flex items-center gap-1">
                <FileText className="w-3 h-3" aria-hidden="true" />
                <span>{m.fileName}</span>
              </div>
            )}

            {m.role === 'error' && (
              <div className="flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="whitespace-pre-wrap">{m.text}</p>
              </div>
            )}

            {m.role !== 'error' && <p className="whitespace-pre-wrap">{m.text}</p>}

            {m.appliedSpecsName && (
              <div className="mt-2 pt-2 border-t border-slate-100 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">Đã đồng bộ vào 車両諸元: {m.appliedSpecsName}</span>
                </div>

                {m.extractedSpecs && onSaveToLibrary && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={Boolean(savedMsgIds[m.id])}
                      onClick={() => {
                        if (!m.extractedSpecs) return;
                        const saved = onSaveToLibrary(m.extractedSpecs);
                        onApplySpecs(saved);
                        setSavedMsgIds((prev) => ({ ...prev, [m.id]: true }));
                      }}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                        savedMsgIds[m.id]
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                          : 'bg-sky-600 hover:bg-sky-700 text-white'
                      }`}
                    >
                      {savedMsgIds[m.id] ? (
                        <>
                          <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Đã thêm vào thư viện xe / 保存済</span>
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Thêm vào thư viện xe / ライブラリへ保存</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => m.extractedSpecs && onApplySpecs({ ...m.extractedSpecs })}
                      title="Áp dụng lại thông số này / 再適用"
                      className="px-2 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Dùng</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {isLoading && (
          <div className="flex items-center gap-2 text-xs text-slate-600 p-3 bg-slate-50 border border-slate-200 rounded">
            <Loader2 className="w-4 h-4 animate-spin text-sky-600" aria-hidden="true" />
            <span>Đang phân tích thông số bằng Gemini AI... / AI解析中...</span>
          </div>
        )}
      </div>

      {/* Quick Prompts + Input */}
      <div className="p-3 border-t border-slate-200 bg-white space-y-2 shrink-0">
        <div className="space-y-1">
          <div className="text-[11px] text-slate-500">Mẫu lệnh nhanh / クイック入力:</div>
          <div className="flex flex-col gap-1">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={isLoading}
                onClick={() => handleSubmit(q)}
                className="text-left text-[11px] px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 truncate transition-colors cursor-pointer disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit();
          }}
          className="flex items-end gap-2"
        >
          <textarea
            rows={2}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder="Nhập kích thước, tên xe (vd: Xe cẩu 25t) hoặc dán link URL thông số..."
            aria-label="Nhập câu lệnh trích xuất thông số xe"
            className="flex-1 text-xs p-2 border border-slate-200 rounded bg-slate-50 focus:bg-white focus:border-sky-600 focus:outline-none resize-none"
          />
          <button
            type="submit"
            disabled={isLoading || (!inputText.trim() && !attachedFile)}
            aria-label="Gửi yêu cầu AI"
            className="px-3 py-2 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white rounded text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 h-9"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Gửi</span>
          </button>
        </form>
      </div>
    </div>
  );
};
