# GP & RIO Manager

## Đồng bộ máy tính và điện thoại

Đăng nhập cùng tài khoản quản trị trên các thiết bị nhập liệu. Khi cài mới, mở ứng dụng lần đầu lúc có mạng để tải dữ liệu. Nhân viên dùng `viewer.html` với tài khoản được cấp quyền chỉ xem.

- **Đã lưu trên máy** có nghĩa là trình duyệt đã giữ thay đổi. Khi có mạng, mở ứng dụng để tự gửi tiếp. Điện thoại có thể dừng ứng dụng chạy nền.
- **Đã đồng bộ** kèm số phiên bản cho biết cloud đã xác nhận bản lưu. Trước khi gỡ ứng dụng, xóa dữ liệu trình duyệt hoặc đổi máy, hãy chờ dòng này và kiểm tra bản tự động trong thư mục đã chọn.
- **Cần đối chiếu** xuất hiện khi các thiết bị sửa cùng một mục hoặc thay đổi có liên quan. Bấm **Đối chiếu**, kiểm tra từng bản, rồi chọn bản đúng. Có thể tải JSON đối chiếu trước khi quyết định.
- Nếu cùng thu tiền cho một hóa đơn, kiểm tra mã phiếu và số tiền. Chỉ xác nhận giữ tất cả khi đó là những khoản thu riêng. Nếu nhập trùng, đóng cửa sổ, sửa phiếu rồi bấm **Đồng bộ ngay**.
- Nếu máy đã có dữ liệu nhưng chưa liên kết với cloud, hãy sao lưu JSON trước khi tải bản cloud. Việc khôi phục JSON hoặc đặt lại dữ liệu gốc cũng có thể thay đổi dữ liệu trên các máy khác.
- Khi sửa hóa đơn đã thu một phần, nút **TT đủ 100%** trừ các phiếu thu đã có. Nếu chuyển hóa đơn sang khách hàng khác, kiểm tra cả phiếu thu liên quan trước khi xác nhận.
- Khi xuất Excel lần đầu, cần có mạng để tải công cụ tạo tệp. Ứng dụng có thể dùng lại công cụ này khi còn trong bộ nhớ đệm.

## Sao lưu lúc 23 giờ Việt Nam

- Máy chủ chạy `gp-rio-daily-backup-vn` lúc 16 giờ UTC, kể cả khi máy tính đã tắt. `supabase-backups.sql` là bản thiết lập một lần sau khi đã có dữ liệu trong `gp_rio_sync`. Dự án hiện tại đã cài đặt. Kiểm tra lần chạy gần nhất trong Supabase Cron nếu lịch sử bị thiếu ngày.
- Hệ thống giữ 30 ngày gần nhất trên cùng dự án Supabase. Bản sao chỉ gồm sổ đã đồng bộ, gồm cả thông tin công ty. Tài khoản đăng nhập, danh sách cấp quyền, mã nguồn, dữ liệu chưa đồng bộ và tệp riêng trên máy nằm ngoài phạm vi này.
- Trên Chrome hoặc Edge máy tính, đăng nhập quản trị và vào [Sao lưu tự động](https://jdnfsdjfn.github.io/gp-rio-manager.github.io/#sao-luu). Tạo thư mục `File web nhớt` trong Downloads nếu chưa có, chọn đúng thư mục rồi cấp quyền ghi. Chỉ kết nối trên máy riêng vì tệp chứa dữ liệu kinh doanh dạng JSON đọc được.
- Sau khi đồng bộ, web tự cập nhật `GP_RIO_moi_nhat.json` trên máy đã cấp quyền. Mở lại bằng cùng trình duyệt và hồ sơ để chép bù các bản hằng ngày. Vào Cài đặt để cấp lại quyền nếu trình duyệt yêu cầu. **Ngắt kết nối** dừng chép trên hồ sơ đó, vẫn giữ các tệp đã lưu và lịch sao lưu trên máy chủ. Tệp trên máy không tự bị xóa.
- **Lịch sử sao lưu** cho phép khôi phục bản đã chọn. Chờ mọi thiết bị đồng bộ xong và ngừng nhập liệu trước khi xác nhận thay thế sổ. Có thể khôi phục một tệp trên máy qua **Lịch sử sao lưu → Khôi phục từ tệp trên máy**.

## Kiểm thử giao diện và đồng bộ

Dùng Node.js và Playwright có cài Chromium và WebKit. Chạy `node tests/sync.cjs` từ thư mục dự án. Có thể chọn một trình duyệt bằng `node tests/sync.cjs chromium` hoặc `node tests/sync.cjs webkit`.

Chạy `node tests/app.cjs` để kiểm tra các màn hình, nhập liệu, in phiếu và khôi phục JSON trên năm kích thước màn hình mô phỏng. Có thể chạy từng cấu hình bằng cách thêm `desktop`, `android`, `compact`, `iphone` hoặc `ipad` sau lệnh.

Bộ kiểm thử đồng bộ chạy máy chủ HTTP trên máy cục bộ, dùng dữ liệu giả và chuyển yêu cầu Supabase về máy chủ này. Không cần tài khoản thật.

## Cập nhật ứng dụng

Khi thay đổi mã đồng bộ, tăng phiên bản của `sync.js` trong cả `index.html` và `sw.js`, đồng thời đổi tên bộ nhớ đệm trong `sw.js`. Thư viện trong `vendor/supabase-2.49.4` là bản UMD từ gói `@supabase/supabase-js@2.49.4` và có giấy phép MIT đi kèm.
