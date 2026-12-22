import { createContext, useContext, type ReactNode } from "react";
import { useGetMe, getGetMeQueryKey, type User } from "@workspace/api-client-react";
import { errorStatus } from "@/lib/product";

/** Fields the API returns (or will return) beyond the generated User contract. */
export type SessionUser = User & {
  walletBalance?: number | null;
  isBanned?: boolean | null;
  emailVerified?: boolean | null;
  isVerified?: boolean | null;
};

interface AuthContextType {
  user: SessionUser | null | undefined;
  isLoading: boolean;
  isAuthenticated: boolean;
  sessionError: unknown;
  isBanned: boolean;
  isUnverified: boolean;
  refetch: () => void;
}
const AuthContext = createContext<AuthContextType>({ user: null, isLoading: true, isAuthenticated: false, sessionError: null, isBanned: false, isUnverified: false, refetch: () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const { data, isLoading, error, refetch } = useGetMe({
    query: { queryKey: getGetMeQueryKey(), retry: false, staleTime: 5 * 60 * 1000, gcTime: 10 * 60 * 1000, refetchOnWindowFocus: true, refetchInterval: 5 * 60 * 1000, refetchOnReconnect: true },
  });
  const user = (data ?? null) as SessionUser | null;
  const sessionError = error && errorStatus(error) !== 401 ? error : null;
  const isBanned = !!user?.isBanned || errorStatus(error) === 403;
  const isUnverified = !!user && (user.emailVerified === false || user.isVerified === false);
  return (
    <AuthContext.Provider value={{ user, isLoading, isAuthenticated: !!user, sessionError, isBanned, isUnverified, refetch: () => { void refetch(); } }}>
      {children}
    </AuthContext.Provider>
  );
}
export const useAuth = () => useContext(AuthContext);
