# GP & RIO Manager

## Đồng bộ máy tính và điện thoại

Đăng nhập cùng tài khoản quản trị trên các thiết bị nhập liệu. Khi cài mới, mở ứng dụng lần đầu lúc có mạng để tải dữ liệu. Nhân viên dùng `viewer.html` với tài khoản được cấp quyền chỉ xem.

- **Đã lưu trên máy** có nghĩa là trình duyệt đã giữ thay đổi. Khi có mạng, mở ứng dụng để tự gửi tiếp. Điện thoại có thể dừng ứng dụng chạy nền.
- **Đã đồng bộ** kèm số phiên bản cho biết cloud đã xác nhận bản lưu. Trước khi gỡ ứng dụng, xóa dữ liệu trình duyệt hoặc đổi máy, hãy chờ dòng này và tải thêm bản sao JSON trong Cài đặt.
- **Cần đối chiếu** xuất hiện khi các thiết bị sửa cùng một mục hoặc thay đổi có liên quan. Bấm **Đối chiếu**, kiểm tra từng bản, rồi chọn bản đúng. Có thể tải JSON đối chiếu trước khi quyết định.
- Nếu cùng thu tiền cho một hóa đơn, kiểm tra mã phiếu và số tiền. Chỉ xác nhận giữ tất cả khi đó là những khoản thu riêng. Nếu nhập trùng, đóng cửa sổ, sửa phiếu rồi bấm **Đồng bộ ngay**.
- Nếu máy đã có dữ liệu nhưng chưa liên kết với cloud, hãy sao lưu JSON trước khi tải bản cloud. Việc khôi phục JSON hoặc đặt lại dữ liệu gốc cũng có thể thay đổi dữ liệu trên các máy khác.
- Khi sửa hóa đơn đã thu một phần, nút **TT đủ 100%** trừ các phiếu thu đã có. Nếu chuyển hóa đơn sang khách hàng khác, kiểm tra cả phiếu thu liên quan trước khi xác nhận.
- Khi xuất Excel lần đầu, cần có mạng để tải công cụ tạo tệp. Ứng dụng có thể dùng lại công cụ này khi còn trong bộ nhớ đệm.

## Kiểm thử giao diện và đồng bộ

Dùng Node.js và Playwright có cài Chromium và WebKit. Chạy `node tests/sync.cjs` từ thư mục dự án. Có thể chọn một trình duyệt bằng `node tests/sync.cjs chromium` hoặc `node tests/sync.cjs webkit`.

Chạy `node tests/app.cjs` để kiểm tra các màn hình, nhập liệu, in phiếu và khôi phục JSON trên năm kích thước màn hình mô phỏng. Có thể chạy từng cấu hình bằng cách thêm `desktop`, `android`, `compact`, `iphone` hoặc `ipad` sau lệnh.

Bộ kiểm thử đồng bộ chạy máy chủ HTTP trên máy cục bộ, dùng dữ liệu giả và chuyển yêu cầu Supabase về máy chủ này. Không cần tài khoản thật.

## Cập nhật ứng dụng

Khi thay đổi mã đồng bộ, tăng phiên bản của `sync.js` trong cả `index.html` và `sw.js`, đồng thời đổi tên bộ nhớ đệm trong `sw.js`. Thư viện trong `vendor/supabase-2.49.4` là bản UMD từ gói `@supabase/supabase-js@2.49.4` và có giấy phép MIT đi kèm.
