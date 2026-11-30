# Avatar storage

Profile photos use the dedicated Image Token service used by the KHACHSAN app. The authenticated `/api/user/avatar` route accepts one image in memory, forwards it to the image service, and stores only the public token URL in the chat user record. It does not write avatar bytes to the Chat Backend upload directory or server `.82` disk.

Configure these variables on the backend host only:

- `CHAT_AVATAR_IMAGE_API_TOKEN`: Image Token service credential.
- `CHAT_AVATAR_IMAGE_UPLOAD_URL`: defaults to `http://192.168.1.87/createtoken/index.php`.
- `CHAT_AVATAR_IMAGE_USER` and `CHAT_AVATAR_IMAGE_USER_TOKEN`: optional service identity values if required by the image server.
- `CHAT_AVATAR_IMAGE_PUBLIC_BASE_URL`: defaults to `https://sof.com.vn/loadimage/`.

Chat image and file attachments follow their existing device-first local media flow and are separate from profile avatar uploads.
