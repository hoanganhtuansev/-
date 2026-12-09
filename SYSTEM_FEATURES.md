# Yêu Cầu Xây Dựng Ứng Dụng: 車両軌跡図作成ツール (Kiseki-zu Pro)

Hãy xây dựng một ứng dụng web mô phỏng quỹ đạo xe hạng nặng (軌跡図) và thao tác cẩu lắp ngoài công trường, giao diện chuyên nghiệp giống phần mềm CAD, hỗ trợ chuyển đổi tiếng Nhật / tiếng Việt và chế độ Sáng / Tối.

## Các tính năng cần có:

1. **Quản lý phương tiện & thông số xe**
   - Có sẵn các loại xe phổ biến: xe tải 4t, 10t, đầu kéo container 20ft, rơ-moóc sàn thấp 35t (16 bánh), cần cẩu bánh lốp 25t và 70t.
   - Cho phép tùy chỉnh kích thước, góc lái, bán kính quay tối thiểu của từng xe.
   - Mô hình xe hiển thị chân thực, đặc biệt ở chế độ 3D.

2. **Mô phỏng quỹ đạo 2D, 3D và Bản đồ thực tế**
   - Hỗ trợ xem ở 4 chế độ: 2D CAD, 3D, Chia đôi 2D + 3D, và xem trực tiếp trên Google Maps 2D / Earth 3D (khi không có bản vẽ).
   - Hỗ trợ vẽ lộ trình bằng cách chấm điểm, vẽ đường tự do, chạy tiến và tự động lùi.
   - Cho phép đặt vật cản trên công trường (bó vỉa, tường rào, cây xanh, cột trụ), tự động cảnh báo va chạm và kiểm tra bán kính quay.
   - Có thanh phát mô phỏng (chạy/dừng, tua tiến trình, chỉnh tốc độ) và hiển thị thông số vận hành.

3. **Mô phỏng Cần cẩu (クレーン) & Hàng hóa BESS / Tủ điện**
   - Cho phép nhập kích thước và khối lượng của BESS, tủ điện hoặc vật cần chở/cẩu; hiển thị trực tiếp vật hàng trên rơ-moóc/xe tải và dưới móc cẩu.
   - Mô phỏng đầy đủ 2 giai đoạn của cần cẩu: di chuyển vào/ra công trường và ra chân chống, xoay toa, nâng/vươn cần để cẩu hàng.
   - Tự động đề xuất loại cẩu, độ mở chân chống, chiều dài cần và góc nâng phù hợp; kiểm tra tải trọng an toàn.
   - Dùng AI đọc bản thông số (仕様書 dạng PDF, ảnh, link hoặc văn bản) để tự động thiết kế và lưu mẫu cẩu mới.

4. **Thiết kế mặt bằng có độ nghiêng / độ dốc**
   - Cho phép thiết lập độ dốc dọc, độ dốc ngang và hướng dốc thay vì chỉ mặt phẳng.
   - Hiển thị xe và mặt bằng nghiêng trực quan, kiểm tra nguy cơ chạm gầm/đầu/đuôi xe khi lên xuống dốc.

5. **Nhập / Xuất bản vẽ & AI sinh lộ trình**
   - Nhập bản vẽ mặt bằng DXF và PDF, có công cụ đo chuẩn hóa tỷ lệ và chỉnh góc bản vẽ.
   - Nút AI tự động sinh lộ trình tối ưu dựa trên bản vẽ PDF hoặc DXF đã nhập.
   - Xuất bản vẽ quỹ đạo ra DXF, PDF và lưu/mở lại dự án.
