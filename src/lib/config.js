const config = {
  appName: "Ai Hair Style Simulator",
  auth: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    },
    secret: process.env.NEXTAUTH_SECRET,
    // The trailing slash is stripped here rather than at each place the URL
    // is used: a path is appended to it ("/pricing"), and a base that already
    // ends in a slash produces "//pricing" — a different path to the browser,
    // and a dead end for a customer who has just paid.
    url: (process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/+$/, ""),
  },
  stripe: {
    publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    secretKey: process.env.STRIPE_SECRET_KEY,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    plans: {
      basic: { id: "basic", name: "Basic Pack", credits: 1000, price: 500 },
      standard: { id: "standard", name: "Standard Pack", credits: 2000, price: 1000 },
      pro: { id: "pro", name: "Professional Pack", credits: 4000, price: 2000 },
      business: { id: "business", name: "Business Pack", credits: 10000, price: 5000 },
    }
  },
  ai: {
    // Which image backend is active. The provider's own credential lives in
    // the provider's module (`src/lib/ai/providers/<name>.js`) and is read
    // from the environment there — deliberately not here, because this file is
    // bundled into the browser and a key in it would be one refactor away from
    // leaking.
    provider: process.env.AI_PROVIDER || "minimax",
    generationCost: 18, // Deducted per AI call
  }
};
export default config;
