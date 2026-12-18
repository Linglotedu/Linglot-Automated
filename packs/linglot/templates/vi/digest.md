Tin buổi sáng của Linglot, {{dateVi}}
Bot: {{stateVi}}; Zalo {{zaloVi}}.
Hôm qua bot đã gửi {{sentYesterday}} tin.
{{#if draftTotal}}Tin nháp hôm qua: {{draftTotal}}
{{#each draftLines}}- {{this}}
{{/each}}{{/if}}{{#if noDrafts}}Hôm qua không có tin nháp.
{{/if}}{{#if unconfirmed}}Có {{unconfirmed}} nhóm chưa có người xác nhận.
{{/if}}{{#if alertLines}}Cảnh báo từ lần trước:
{{#each alertLines}}- {{this}}
{{/each}}{{/if}}{{#if joiners}}Thành viên mới trong phòng điều khiển (chưa được cấp quyền):
{{#each joiners}}- {{this}}
{{/each}}{{/if}}
