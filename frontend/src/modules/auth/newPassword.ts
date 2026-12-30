export function newPasswordError(value: string) {
  // Match the API's character count without trimming the submitted password.
  const length = Array.from(value).length
  return value.trim() && length >= 12 && length <= 128 ? '' : '密码须为 12 至 128 个字符，不能全为空格。'
}
