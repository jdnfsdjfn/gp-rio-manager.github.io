# GP & RIO Manager

## Đồng bộ máy tính và điện thoại

Đăng nhập cùng tài khoản quản trị trên các thiết bị nhập liệu. Khi cài mới, mở ứng dụng lần đầu lúc có mạng để tải dữ liệu. Nhân viên dùng `viewer.html` với tài khoản được cấp quyền chỉ xem.

- **Đã lưu trên máy** có nghĩa là trình duyệt đã giữ thay đổi. Khi có mạng, mở ứng dụng để tự gửi tiếp. Điện thoại có thể dừng ứng dụng chạy nền.
- **Đã đồng bộ** kèm số phiên bản cho biết cloud đã xác nhận bản lưu. Trước khi gỡ ứng dụng, xóa dữ liệu trình duyệt hoặc đổi máy, hãy chờ dòng này và tải thêm bản sao JSON trong Cài đặt.
- **Cần đối chiếu** xuất hiện khi các thiết bị sửa cùng một mục hoặc thay đổi có liên quan. Bấm **Đối chiếu**, kiểm tra từng bản, rồi chọn bản đúng. Có thể tải JSON đối chiếu trước khi quyết định.
- Nếu cùng thu tiền cho một hóa đơn, kiểm tra mã phiếu và số tiền. Chỉ xác nhận giữ tất cả khi đó là những khoản thu riêng. Nếu nhập trùng, đóng cửa sổ, sửa phiếu rồi bấm **Đồng bộ ngay**.
- Nếu máy đã có dữ liệu nhưng chưa liên kết với cloud, hãy sao lưu JSON trước khi tải bản cloud. Việc khôi phục JSON hoặc đặt lại dữ liệu gốc cũng có thể thay đổi dữ liệu trên các máy khác.

## Kiểm thử đồng bộ

Dùng Node.js và Playwright có cài Chromium và WebKit. Chạy `node tests/sync.cjs` từ thư mục dự án. Có thể chọn một trình duyệt bằng `node tests/sync.cjs chromium` hoặc `node tests/sync.cjs webkit`.

Bộ kiểm thử chạy máy chủ HTTP trên máy cục bộ, dùng dữ liệu giả và chuyển yêu cầu Supabase về máy chủ này. Không cần tài khoản thật.

## Cập nhật ứng dụng

Khi thay đổi mã đồng bộ, tăng phiên bản của `sync.js` trong cả `index.html` và `sw.js`, đồng thời đổi tên bộ nhớ đệm trong `sw.js`. Thư viện trong `vendor/supabase-2.49.4` là bản UMD từ gói `@supabase/supabase-js@2.49.4` và có giấy phép MIT đi kèm.
