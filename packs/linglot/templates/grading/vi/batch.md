{{#if late}}Bài workbook nộp muộn{{/if}}{{#if onTime}}Bài workbook{{/if}} lớp {{classId}} tuần {{from}}–{{to}}: {{me}} đã chấm {{count}} bài, chờ {{you}} duyệt.
{{#each lines}}{{this}}
{{/each}}{{#if hasWaiting}}{{waiting}}
{{/if}}{{#if hasNoFamily}}{{noFamily}}
{{/if}}{{#if hasUnsure}}Dấu ? trên ảnh là câu {{me}} đọc chưa chắc (không tính sai). {{You}} quyết từng câu, hoặc trả lời “ok hết” để tính theo cách {{me}} đọc.
{{/if}}Sửa thì {{you}} nhắn, ví dụ “Minh câu 3 đúng, câu 5 sai; An 8,5” (trả lời vào ảnh bài của bạn nào thì không cần ghi tên). Đúng hết thì {{you}} trả lời “ok”. Ảnh bài đã chấm ở các tin sau.