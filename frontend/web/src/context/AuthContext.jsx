import { useEffect, useState } from 'react'
import AuthContext from './authContext.js'
import {
  hashPassword,
  generateSalt,
  verifyPassword,
} from '../utils/crypto'
import { migrateLegacyDataForUser } from '../hooks/useUserStorage'
import authService from '../services/authService'
import { isMockEnabled, TOKEN_STORAGE_KEY } from '../config/apiConfig'
import apiClient from '../services/apiClient'

const SESSION_KEY = 'rakshapath_demo_session'
const USERS_KEY = 'rakshapath_demo_users'

function readStorage(key, fallback) {
  try {
    const stored = localStorage.getItem(key)
    return stored ? JSON.parse(stored) : fallback
  } catch (error) {
    console.error(`Unable to read ${key}:`, error)
    return fallback
  }
}

function isTokenExpired(token) {
  try {
    const parts = String(token || '').split('.')
    if (parts.length === 3) {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
      if (payload.exp && payload.exp * 1000 < Date.now()) {
        return true
      }
    }
  } catch {
    // Non-JWT or opaque token strings are validated by the backend /me endpoint
  }
  return false
}

function getInitialUser() {
  const storedUser = readStorage(SESSION_KEY, null)
  if (!storedUser) return null

  // In live backend mode, strictly require an active, unexpired JWT token.
  // Stale LocalStorage demo sessions without a valid token cannot authenticate.
  if (!isMockEnabled()) {
    const token = apiClient.getAuthToken()
    if (!token) {
      authService.clearSession()
      return null
    }

    if (isTokenExpired(token)) {
      console.warn('Stored JWT session has expired. Clearing session.')
      authService.clearSession()
      return null
    }
  }

  return storedUser
}

export function AuthProvider({ children }) {
  const [users, setUsers] = useState(() =>
    readStorage(USERS_KEY, [])
  )

  const [user, setUser] = useState(getInitialUser)

  // Persist demo accounts.
  useEffect(() => {
    try {
      localStorage.setItem(USERS_KEY, JSON.stringify(users))
    } catch (error) {
      console.error('Unable to save demo accounts:', error)
    }
  }, [users])

  // Persist authenticated session.
  useEffect(() => {
    try {
      if (user) {
        localStorage.setItem(SESSION_KEY, JSON.stringify(user))
      } else {
        localStorage.removeItem(SESSION_KEY)
      }
    } catch (error) {
      console.error('Unable to save session:', error)
    }
  }, [user])

  // Handle expired or invalid JWT sessions and cross-tab auth state changes.
  useEffect(() => {
    const unsubscribe = apiClient.onUnauthorized(() => {
      authService.clearSession()
      setUser(null)
    })

    const handleStorageChange = (event) => {
      if (isMockEnabled()) return
      if (event.key === TOKEN_STORAGE_KEY && !event.newValue) {
        apiClient.clearAuthToken()
        setUser(null)
      } else if (event.key === SESSION_KEY && !event.newValue) {
        apiClient.clearAuthToken()
        setUser(null)
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', handleStorageChange)
    }

    return () => {
      unsubscribe()
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', handleStorageChange)
      }
    }
  }, [])

  // Revalidate restored live session against backend GET /me on mount.
  useEffect(() => {
    if (isMockEnabled()) return undefined
    const isUnitTestWithoutProbe =
      typeof import.meta !== 'undefined' &&
      import.meta.env?.MODE === 'test' &&
      !(typeof window !== 'undefined' && window.__TEST_ENABLE_ME_PROBE__)
    if (isUnitTestWithoutProbe) return undefined

    const token = apiClient.getAuthToken()
    if (!token) return undefined

    let active = true
    authService
      .getRemoteProfile()
      .then((freshUser) => {
        if (active && freshUser) {
          setUser(freshUser)
        }
      })
      .catch((err) => {
        if (active && err?.isUnauthorized) {
          authService.clearSession()
          setUser(null)
        }
      })

    return () => {
      active = false
    }
  }, [])

  // ====================================================
  // REGISTRATION
  // ====================================================

  const register = async ({
    name,
    email,
    phone = '',
    password,
    role = 'Traveller',
  }) => {
    const normalizedEmail = email
      ? email.trim().toLowerCase()
      : ''

    const normalizedPhone = phone
      ? phone.trim()
      : ''

    if (!normalizedEmail && !normalizedPhone) {
      return {
        success: false,
        message: 'Please provide an email address or phone number.',
      }
    }

    // Live backend registration.
    if (!isMockEnabled()) {
      try {
        const response = await authService.registerRemote({
          name: name.trim(),
          email: normalizedEmail || null,
          phone: normalizedPhone || null,
          password,
          role,
        })

        const authUser = response.user

        migrateLegacyDataForUser(authUser.id)
        setUser(authUser)

        return {
          success: true,
          user: authUser,
        }
      } catch (error) {
        return {
          success: false,
          message: error.message || 'Registration failed.',
        }
      }
    }

    // Local demo registration.
    const existingEmail = normalizedEmail
      ? users.find((account) => account.email === normalizedEmail)
      : null

    if (existingEmail) {
      return {
        success: false,
        message: 'An account with this email already exists.',
      }
    }

    const existingPhone = normalizedPhone
      ? users.find((account) => account.phone === normalizedPhone)
      : null

    if (existingPhone) {
      return {
        success: false,
        message: 'An account with this phone number already exists.',
      }
    }

    try {
      const salt = generateSalt()
      const credentials = await hashPassword(password, salt)

      const newUser = {
        id: crypto.randomUUID(),
        name: name.trim(),
        email: normalizedEmail,
        ...(normalizedPhone && { phone: normalizedPhone }),
        salt: credentials.salt,
        passwordHash: credentials.passwordHash,
        kdf: credentials.kdf,
        iterations: credentials.iterations,
        hash: credentials.hash,
        role,
      }

      setUsers((previousUsers) => {
        const next = [...previousUsers, newUser]

        try {
          localStorage.setItem(USERS_KEY, JSON.stringify(next))
        } catch (error) {
          console.error('Unable to save demo accounts:', error)
        }

        return next
      })

      const demoUser = {
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        ...(newUser.phone && { phone: newUser.phone }),
        role: newUser.role,
      }

      migrateLegacyDataForUser(demoUser.id)
      setUser(demoUser)

      return {
        success: true,
        user: demoUser,
      }
    } catch (error) {
      console.error('Registration failed:', error)

      return {
        success: false,
        message: error.message || 'Unable to create account.',
      }
    }
  }

  // ====================================================
  // LOGIN
  // ====================================================

  const login = async ({
    email,
    phone,
    identifier,
    password,
  }) => {
    const loginIdentifier = String(
      identifier || email || phone || ''
    ).trim()

    if (!loginIdentifier) {
      return {
        success: false,
        message: 'Please enter your email or phone number.',
      }
    }

    // Live backend login.
    if (!isMockEnabled()) {
      try {
        const response = await authService.loginRemote({
          identifier: loginIdentifier,
          password,
        })

        const authUser = response.user

        migrateLegacyDataForUser(authUser.id)
        setUser(authUser)

        return {
          success: true,
          user: authUser,
        }
      } catch (error) {
        return {
          success: false,
          message: error.message || 'Invalid email or password.',
        }
      }
    }

    // Local demo login supports email or registered phone number.
    const normalizedEmail = loginIdentifier.toLowerCase()
    const strippedPhone = loginIdentifier.replace(/[\s()-]/g, '').replace(/^\+91/, '')

    const existingUser = users.find(
      (account) =>
        account.email === normalizedEmail ||
        (account.phone && (account.phone === loginIdentifier || account.phone === strippedPhone))
    )

    if (!existingUser) {
      return {
        success: false,
        message: 'Invalid email or password.',
      }
    }

    try {
      const verification = await verifyPassword(
        password,
        existingUser
      )

      if (!verification.valid) {
        return {
          success: false,
          message: 'Invalid email or password.',
        }
      }

      // Upgrade older password hashes when necessary.
      if (verification.needsUpgrade) {
        const salt = generateSalt()
        const credentials = await hashPassword(password, salt)

        const updatedAccount = {
          ...existingUser,
          salt: credentials.salt,
          passwordHash: credentials.passwordHash,
          kdf: credentials.kdf,
          iterations: credentials.iterations,
          hash: credentials.hash,
        }

        delete updatedAccount.password

        setUsers((previousUsers) => {
          const next = previousUsers.map((account) =>
            account.id === existingUser.id
              ? updatedAccount
              : account
          )

          try {
            localStorage.setItem(USERS_KEY, JSON.stringify(next))
          } catch (error) {
            console.error('Unable to save demo accounts:', error)
          }

          return next
        })
      }

      const demoUser = {
        id: existingUser.id,
        name: existingUser.name,
        email: existingUser.email,
        role: existingUser.role,
      }

      migrateLegacyDataForUser(demoUser.id)
      setUser(demoUser)

      return {
        success: true,
        user: demoUser,
      }
    } catch (error) {
      console.error('Login error:', error)

      return {
        success: false,
        message: error.message || 'Unable to authenticate.',
      }
    }
  }

  // ====================================================
  // LOGOUT
  // ====================================================

  const logout = () => {
    authService.clearSession()
    setUser(null)
  }

  // ====================================================
  // PROFILE UPDATE
  // ====================================================

  const updateProfile = async ({ name, email, phone }) => {
    if (!user) {
      return {
        success: false,
        message: 'No authenticated user.',
      }
    }

    const normalizedName = name.trim()
    const normalizedEmail = email
      ? email.trim().toLowerCase()
      : ''

    const normalizedPhone = phone
      ? phone.trim()
      : ''

    // Live backend profile update.
    if (!isMockEnabled()) {
      try {
        const updates = {
          name: normalizedName,
          email: normalizedEmail || null,
          ...(phone !== undefined && {
            phone: normalizedPhone || null,
          }),
        }

        const updatedUser = await authService.updateRemoteProfile(
          updates
        )

        setUser(updatedUser)

        return {
          success: true,
          user: updatedUser,
        }
      } catch (error) {
        return {
          success: false,
          message: error.message || 'Failed to update profile.',
        }
      }
    }

    // Demo profile update.
    const duplicate = users.some(
      (account) =>
        normalizedEmail &&
        account.email === normalizedEmail &&
        account.id !== user.id
    )

    if (duplicate) {
      return {
        success: false,
        message: 'That email address is already in use.',
      }
    }

    const updatedUser = {
      ...user,
      name: normalizedName,
      email: normalizedEmail,
    }

    setUser(updatedUser)

    setUsers((currentUsers) =>
      currentUsers.map((account) =>
        account.id === user.id
          ? {
            ...account,
            name: normalizedName,
            email: normalizedEmail,
          }
          : account
      )
    )

    return {
      success: true,
      user: updatedUser,
    }
  }

  // ====================================================
  // PASSWORD CHANGE
  // ====================================================

  const changePassword = async ({ currentPassword, newPassword }) => {
    if (!user) {
      return { success: false, message: 'No authenticated user.' }
    }

    if (!isMockEnabled()) {
      try {
        await authService.changePasswordRemote({ currentPassword, newPassword })
        return { success: true, message: 'Password changed successfully.' }
      } catch (error) {
        return {
          success: false,
          message: error.message || 'Failed to change password.',
        }
      }
    }

    // Demo password change
    const account = users.find((u) => u.id === user.id)
    if (!account) {
      return { success: false, message: 'User account not found.' }
    }

    const isValid = await verifyPassword(currentPassword, account.salt, account.passwordHash)
    if (!isValid) {
      return { success: false, message: 'Current password is incorrect.' }
    }

    const salt = generateSalt()
    const credentials = await hashPassword(newPassword, salt)
    setUsers((currentUsers) =>
      currentUsers.map((acc) =>
        acc.id === user.id
          ? {
            ...acc,
            salt: credentials.salt,
            passwordHash: credentials.passwordHash,
            kdf: credentials.kdf,
            iterations: credentials.iterations,
            hash: credentials.hash,
          }
          : acc
      )
    )

    return { success: true, message: 'Password changed successfully in this browser.' }
  }

  const activeToken = apiClient.getAuthToken()
  const hasValidLiveToken = Boolean(activeToken && !isTokenExpired(activeToken))

  const syncAuthenticatedUser = (nextUser, nextToken = null) => {
    if (nextToken) {
      apiClient.setAuthToken(nextToken)
    }
    if (nextUser) {
      authService.setCurrentUser(nextUser)
      setUser(nextUser)
    }
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        users,
        isAuthenticated: Boolean(user && (isMockEnabled() || hasValidLiveToken)),
        login,
        register,
        logout,
        updateProfile,
        changePassword,
        syncAuthenticatedUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}