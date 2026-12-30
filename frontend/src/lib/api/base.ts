/**
 * Base API client utility for making authenticated requests
 */

const serverUrl =
  import.meta.env.VITE_SERVER_URL ||
  (import.meta.env.DEV ? "http://127.0.0.1:32201" : window.location.origin)
export const BASE_URL =
  import.meta.env.VITE_OPENWRITE_DESKTOP === "1" ? window.location.origin : serverUrl

export interface ApiRequestOptions extends RequestInit {
  headers?: Record<string, string>
}

/**
 * Error thrown for non-2xx API responses, carrying the HTTP status
 * and the server-provided error code (when present) for callers
 * that need to branch on specific failures.
 */
export class ApiError extends Error {
  code: string | null
  status: number

  constructor(message: string, status: number, code: string | null = null) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = code
  }
}

export function apiFetch(endpoint: string, options: ApiRequestOptions = {}) {
  const isFormData = options.body instanceof FormData
  return fetch(`${BASE_URL}${endpoint}`, {
    credentials: "include",
    ...options,
    // Merged last: a caller that only adds a header must not lose the JSON content type.
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...options.headers,
    },
  })
}

/**
 * Base API call function with authentication
 */
export async function apiCall(endpoint: string, options: ApiRequestOptions = {}) {
  const response = await apiFetch(endpoint, options)

  if (!response.ok) {
    let errorMessage = `API Error: ${response.status} - ${response.statusText}`
    let errorCode: string | null = null
    try {
      const errorBody = await response.json()
      if (errorBody.error) {
        errorMessage = errorBody.error
      } else if (errorBody.message) {
        errorMessage += ` - ${errorBody.message}`
      }
      if (typeof errorBody.code === "string") {
        errorCode = errorBody.code
      }
    } catch {
      // Ignore JSON parse errors for error responses
    }
    throw new ApiError(errorMessage, response.status, errorCode)
  }

  try {
    return await response.json()
  } catch (error) {
    throw new Error(`Invalid JSON response from ${endpoint}: ${error}`)
  }
}

/**
 * Generic API client interface for CRUD operations
 */
export interface ApiClient<T, CreateData = Partial<T>, UpdateData = Partial<T>> {
  create: (data: CreateData) => Promise<T | { success: boolean; id: string }>
  delete?: (id: string) => Promise<{ success: boolean }>
  get: (id: string) => Promise<T>
  list: () => Promise<T[]>
  update?: (id: string, data: UpdateData) => Promise<T | { success: boolean }>
}
