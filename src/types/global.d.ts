declare global {
  interface Window {
    /**
     * Navigate to the auth page with a custom redirect URL
     * @param redirectUrl - URL to redirect to after successful authentication
     */
    navigateToAuth: (redirectUrl: string) => void;
    /** Google Tag Manager / gtag command queue; storefront pages only. */
    dataLayer?: unknown[];
  }
}

export {};