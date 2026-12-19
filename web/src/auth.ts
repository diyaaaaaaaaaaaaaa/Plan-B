import {
  confirmSignIn,
  confirmSignUp,
  fetchAuthSession,
  getCurrentUser,
  resendSignUpCode,
  signIn,
  signOut,
  signUp,
} from 'aws-amplify/auth';
import { Amplify } from 'aws-amplify';

Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId: import.meta.env.VITE_COGNITO_USER_POOL_ID,
      userPoolClientId: import.meta.env.VITE_COGNITO_CLIENT_ID,
    },
  },
});

export type Step = 'otp' | 'confirm-signup' | 'done';

/** Sign up without a password; Cognito emails a confirmation code. */
export async function startSignUp(email: string, phone: string): Promise<void> {
  await signUp({ username: email, options: { userAttributes: { email, phone_number: phone } } });
}

export async function confirmSignup(email: string, code: string): Promise<void> {
  await confirmSignUp({ username: email, confirmationCode: code });
}

export const resendConfirmation = (email: string) => resendSignUpCode({ username: email });

/** Passwordless sign-in: Cognito emails a one-time code. */
export async function startSignIn(email: string): Promise<Step> {
  const out = await signIn({
    username: email,
    options: { authFlowType: 'USER_AUTH', preferredChallenge: 'EMAIL_OTP' },
  });
  switch (out.nextStep.signInStep) {
    case 'CONFIRM_SIGN_IN_WITH_EMAIL_CODE':
      return 'otp';
    case 'CONFIRM_SIGN_UP':
      return 'confirm-signup';
    case 'DONE':
      return 'done';
    default:
      throw new Error(`Unexpected sign-in step: ${out.nextStep.signInStep}`);
  }
}

export async function submitOtp(code: string): Promise<void> {
  const out = await confirmSignIn({ challengeResponse: code });
  if (!out.isSignedIn) throw new Error('That code did not complete sign-in. Try again.');
}

export async function currentUserEmail(): Promise<string | null> {
  try {
    const u = await getCurrentUser();
    return u.signInDetails?.loginId ?? u.username;
  } catch {
    return null;
  }
}

/** The API authorizer checks the ID token (its audience is our app client). */
export async function idToken(): Promise<string> {
  const s = await fetchAuthSession();
  const t = s.tokens?.idToken?.toString();
  if (!t) throw new Error('Not signed in');
  return t;
}

export const logout = () => signOut();
