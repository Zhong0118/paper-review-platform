import type { AxiosError } from 'axios'
import type { ApiResponse } from './request'

type ApiFailure = AxiosError<ApiResponse<unknown>>

export function apiStatus(error: unknown) {
  return (error as ApiFailure | null)?.response?.status
}

export function apiErrorCode(error: unknown) {
  return (error as ApiFailure | null)?.response?.data?.code
}

export function isConflict(error: unknown) {
  const code = apiErrorCode(error)
  return apiStatus(error) === 409 || code === 'VERSION_CONFLICT' || code === 'STATE_TRANSITION_DENIED'
}

export function isAccessDenied(error: unknown) {
  const status = apiStatus(error)
  const code = apiErrorCode(error)
  return status === 401 || status === 403 || status === 404 ||
    code === 'AUTH_REQUIRED' || code === 'ACCESS_DENIED' || code === 'RESOURCE_NOT_FOUND'
}

export function isUnconfirmedWrite(error: unknown) {
  const status = apiStatus(error)
  return !isConflict(error) && !isAccessDenied(error) && (!status || status === 408 || status >= 500)
}
