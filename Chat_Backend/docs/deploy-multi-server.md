# Deploy SOF CHAT backend trên nhiều server

Tài liệu này mô tả cách cập nhật source trên nhiều Linux server, giữ riêng cấu hình và dữ liệu từng máy, rồi gán tài khoản vào đúng API domain bằng trường CouchDB `779`.

## Mô hình hiện tại

- Mỗi backend phải có `CHAT_PUBLIC_API_BASE_URL` trùng với giá trị `779` của tài khoản được phép đăng nhập. Ví dụ cả hai giá trị là `https://chat.example.com/mobilechat-api`.
- Trong CouchDB tên field vẫn là chuỗi `779`. Khi đồng bộ sang collection `users` của MongoDB, backend lưu giá trị ấy trong field `lv779`.
- Khi backend khởi động, nó chuyển dữ liệu MongoDB cũ từ `chatApiDomain` sang `lv779` (nếu `lv779` chưa có giá trị) rồi bỏ field cũ. Lần đồng bộ CouchDB kế tiếp lấy `779` làm nguồn chính.
- Backend tìm tài khoản trong các CouchDB database qua document ID `lv_lv0066:<username>`. Nếu cùng tài khoản xuất hiện ở nhiều database, tất cả bản sao phải có cùng `779`; script ở phần sau cập nhật tất cả bản sao tìm thấy.
- Có thể chạy các backend độc lập trên nhiều domain để chia tài khoản/công ty thành các cụm riêng. Mỗi cụm cần MongoDB và thư mục upload bền vững, cùng CouchDB/MySQL cần thiết cho xác thực.
- Không cấu hình nhiều tiến trình backend sau cùng một domain để chia realtime traffic. Source hiện dùng adapter Socket.IO trong bộ nhớ và trạng thái gọi/mediasoup trong bộ nhớ từng tiến trình. Socket.IO yêu cầu adapter liên máy chủ để phát event tới socket trên tiến trình khác; riêng adapter Redis cũng chưa chia sẻ trạng thái media của mediasoup. Xem [Socket.IO adapter](https://socket.io/docs/v4/adapter/) và [Redis adapter](https://socket.io/docs/v4/redis-adapter/). Cần thiết kế và kiểm thử tầng realtime/media trước khi chuyển sang active-active.

## 1. Chuẩn bị SSH và server

Trên Windows PowerShell, tạo khóa SSH nếu máy chưa có:

```powershell
ssh-keygen -t ed25519 -C "sofchat-deploy"
```

Thêm **public key** lên từng máy (SSH sẽ hỏi mật khẩu trong terminal; không ghi mật khẩu vào lệnh hoặc file):

```powershell
$servers = @(
  'chungcto@192.168.1.82', 'chungcto@192.168.1.87',
  'chungcto@192.168.1.88', 'chungcto@192.168.1.89',
  'chungcto@192.168.1.181', 'chungcto@192.168.1.182',
  'chungcto@192.168.1.183', 'chungcto@192.168.1.184',
  'chungcto@192.168.1.185', 'chungcto@192.168.1.186',
  'chungcto@192.168.1.187', 'chungcto@192.168.1.188'
)
$publicKey = Get-Content "$env:USERPROFILE\.ssh\id_ed25519.pub" -Raw
foreach ($server in $servers) {
  $publicKey.Trim() | ssh $server 'umask 077; mkdir -p ~/.ssh; cat >> ~/.ssh/authorized_keys; chmod 700 ~/.ssh; chmod 600 ~/.ssh/authorized_keys'
  if ($LASTEXITCODE -ne 0) { throw "SSH key setup failed on $server" }
}
```

Mỗi máy cần Node.js tương thích với dependency trong `package-lock.json`, npm, Git, systemd user services, MongoDB/MySQL/CouchDB connectivity, HTTPS reverse proxy, và C++ build tools/Python nếu `mediasoup` phải biên dịch native. Kiểm tra tiến trình đang giữ port backend trước khi cài service mới để tránh chạy trùng:

```bash
sudo ss -lntp | grep -E ':5000|:5070' || true
systemctl --user list-units --type=service --all | grep -Ei 'chat|node|pm2' || true
```

## 2. Cài source và cấu hình riêng trên từng máy

Ví dụ dùng thư mục `~/mobilechat/source` và service systemd user tên `mobilechat`. Nếu máy đã chạy source ở một đường dẫn khác, dùng đúng đường dẫn/process manager hiện hữu thay vì tạo tiến trình thứ hai.

```bash
mkdir -p "$HOME/mobilechat"
git clone --branch main https://github.com/Junn4423/zalo_chat_clone.git "$HOME/mobilechat/source"
mkdir -p "$HOME/.config/mobilechat" "$HOME/.local/share/mobilechat/uploads"
chmod 700 "$HOME/.config/mobilechat"
install -m 600 /dev/null "$HOME/.config/mobilechat/backend.env"
nano "$HOME/.config/mobilechat/backend.env"
```

Điền cấu hình riêng của server vào `backend.env`; không commit file này:

```dotenv
SERVER_IP=0.0.0.0
PORT=5000
NODE_ENV=production
MONGODB_URI=mongodb://127.0.0.1:27017/mobilechat
JWT_SECRET=<random-secret-dai-va-rieng-cua-cum>
JWT_ALGORITHM=HS256
JWT_EXPIRES=7d
MYSQL_HOST=127.0.0.1
MYSQL_USER=<mysql-user>
MYSQL_PASSWORD=<mysql-password>
MYSQL_DATABASE=<mysql-database>
MYSQL_DATABASE_DOCUMENTS=<mysql-documents-database>
COUCHDB_URL=http://192.168.1.82:5984
COUCHDB_DATABASE=couchdb
COUCHDB_USER_TABLE=lv_lv0066
COUCHDB_USERNAME=<couchdb-user>
COUCHDB_PASSWORD=<couchdb-password>
CHAT_PUBLIC_API_BASE_URL=https://chat.example.com/mobilechat-api
CHAT_UPLOAD_DIR=/home/chungcto/.local/share/mobilechat/uploads
CHAT_RELAY_RETENTION_DAYS=7
```

`MONGODB_URI`, `MYSQL_*`, `JWT_SECRET`, `COUCHDB_*`, upload path và domain phải được chọn theo cụm. Tất cả server phục vụ chung một cụm tài khoản phải dùng cùng JWT secret và backend state cần thiết; không đưa `.env`, mật khẩu hay khóa riêng lên Git.

File/ảnh đính kèm của chat đi theo luồng truyền cục bộ qua Socket.IO; endpoint upload cũ trả `410` và chunk file chat không được ghi vào thư mục backend. `CHAT_UPLOAD_DIR` giữ riêng cho tài sản server-backed/legacy như ảnh nhóm cũ; không dùng nó để lưu nội dung chat.

Cài dependency:

```bash
cd "$HOME/mobilechat/source/Chat_Backend"
npm ci --omit=dev
```

Tạo user service systemd. Lệnh này lưu đường dẫn Node thực tế vào unit để service không phụ thuộc shell profile:

```bash
NODE_BIN="$(command -v node)"
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/mobilechat.service" <<EOF
[Unit]
Description=SOF CHAT backend
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=%h/mobilechat/source/Chat_Backend
EnvironmentFile=%h/.config/mobilechat/backend.env
ExecStart=$NODE_BIN src/index.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=25

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now mobilechat
```

Để user service tự chạy sau reboot dù chưa SSH vào máy:

```bash
sudo loginctl enable-linger "$USER"
```

Xem trạng thái/log:

```bash
systemctl --user --no-pager status mobilechat
journalctl --user -u mobilechat -n 100 --no-pager
curl -fsS http://127.0.0.1:5000/api/meta/storage
```

## 3. Reverse proxy và mạng

Public URL cần HTTPS và prefix `/mobilechat-api`. Cấu hình reverse proxy giữ WebSocket headers và bỏ prefix trước khi chuyển về Express, ví dụ Nginx:

```nginx
location /mobilechat-api/ {
    proxy_pass http://127.0.0.1:5000/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_buffering off;
}
```

Chỉ expose HTTPS qua proxy; không mở MongoDB, MySQL hoặc CouchDB ra Internet. Gọi video mediasoup dùng UDP `40000–49999`. Code hiện đặt `announcedIp: null`, vì vậy server sau NAT cần được cấu hình địa chỉ media công khai trước khi kiểm tra gọi qua Internet.

Kiểm tra từ máy ngoài:

```powershell
curl.exe -fsS https://chat.example.com/mobilechat-api/api/meta/storage
```

JSON trả về phải có `serviceUrl` bằng URL trong `CHAT_PUBLIC_API_BASE_URL` và CouchDB `779`.

## 4. Gán domain vào CouchDB `779`

Script `Chat_Backend/scripts/set-chat-service-domain.mjs` quét mọi CouchDB database không bắt đầu bằng `_`, tìm account document `lv_lv0066:<username>`, và chỉ sửa field `779`. Mặc định script chỉ preview. Trước khi áp dụng cho nhiều tài khoản, chạy preview cho một vài tài khoản và sao lưu CouchDB theo quy trình hiện tại.

Trong PowerShell tại thư mục repo:

```powershell
$env:COUCHDB_URL = 'http://192.168.1.82:5984'
$env:COUCHDB_USERNAME = Read-Host 'CouchDB username'
$securePassword = Read-Host 'CouchDB password' -AsSecureString
$env:COUCHDB_PASSWORD = [System.Net.NetworkCredential]::new('', $securePassword).Password

node .\Chat_Backend\scripts\set-chat-service-domain.mjs --domain https://chat.example.com/mobilechat-api --username giuxe.pro1 --username hrm.pro1
```

Đọc danh sách preview và xác nhận host/tài khoản rồi mới ghi:

```powershell
node .\Chat_Backend\scripts\set-chat-service-domain.mjs --domain https://chat.example.com/mobilechat-api --username giuxe.pro1 --username hrm.pro1 --apply
```

Muốn chuyển toàn bộ account document trong tất cả database sang domain mới thì dùng `--all-users` **chỉ sau khi xem preview**:

```powershell
node .\Chat_Backend\scripts\set-chat-service-domain.mjs --domain https://chat.example.com/mobilechat-api --all-users
node .\Chat_Backend\scripts\set-chat-service-domain.mjs --domain https://chat.example.com/mobilechat-api --all-users --apply
```

Xóa secret khỏi phiên PowerShell sau khi hoàn tất:

```powershell
Remove-Item Env:COUCHDB_PASSWORD, Env:COUCHDB_USERNAME, Env:COUCHDB_URL
```

Nếu mỗi server phục vụ một tập công ty riêng, chạy script với username thuộc cụm đó và domain tương ứng. Đảm bảo mọi thành viên công ty cùng giá trị `lv670` được gán cùng domain `779`; nếu tài khoản bị sao chép trong nhiều database CouchDB, script tự sửa mọi bản sao của account đã chọn.

## 5. Cập nhật nhiều máy sau khi push Git

Sau khi source đã được push lên `origin/main`, chạy lệnh này trong Windows PowerShell. Nó cập nhật tuần tự, cài đúng lockfile, restart service và dừng ngay khi một máy lỗi:

```powershell
$servers = @(
  'chungcto@192.168.1.82', 'chungcto@192.168.1.87',
  'chungcto@192.168.1.88', 'chungcto@192.168.1.89',
  'chungcto@192.168.1.181', 'chungcto@192.168.1.182',
  'chungcto@192.168.1.183', 'chungcto@192.168.1.184',
  'chungcto@192.168.1.185', 'chungcto@192.168.1.186',
  'chungcto@192.168.1.187', 'chungcto@192.168.1.188'
)
$remoteCommand = 'cd "$HOME/mobilechat/source" && git fetch origin main && git switch main && git merge --ff-only origin/main && cd Chat_Backend && npm ci --omit=dev && systemctl --user restart mobilechat && systemctl --user is-active mobilechat'
foreach ($server in $servers) {
  Write-Host "Deploying $server ..."
  ssh $server $remoteCommand
  if ($LASTEXITCODE -ne 0) { throw "Deploy failed on $server; stopped before the next host." }
}
```

Đưa vào `$servers` **chỉ những máy đã cài đúng thư mục, `.env`, systemd unit, domain/proxy và database**. Kiểm tra health URL của từng cụm sau khi cập nhật. Không trỏ nhiều nhóm công ty vào một cụm MongoDB dùng chung nếu mục tiêu là cô lập dữ liệu giữa các domain.

## 6. Quay lui

Nếu health check thất bại, dừng rollout ở máy đó. Trên máy lỗi, xem log rồi quay về commit đang chạy trước đó:

```bash
cd "$HOME/mobilechat/source"
git log -5 --oneline
git switch --detach <commit-truoc>
cd Chat_Backend
npm ci --omit=dev
systemctl --user restart mobilechat
systemctl --user --no-pager status mobilechat
```

Giữ lại bản `.env` và thư mục upload; không xóa hoặc thay bằng source mới khi rollback.
