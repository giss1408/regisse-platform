// Every sentence the console shows for an answer of `auth`, in one place. An unknown code never reaches the screen as a raw code.
const SENTENCES = {
  invalid_credentials: 'Identifiant ou mot de passe incorrect.',
  invalid_totp: 'Code de l’application d’authentification incorrect ou déjà utilisé.',
  totp_required: 'Le code de l’application d’authentification (6 chiffres) est obligatoire.',
  totp_not_set_up: 'L’application d’authentification n’est pas encore configurée pour ce compte. Voir un super administrateur.',
  not_activated: 'Ce compte n’est pas encore activé.',
  account_blocked: 'Ce compte est suspendu.',
  no_access_to_app: 'Ce compte n’a pas accès à la console de l’équipe.',
  login_locked: 'Trop d’essais. Réessayez dans 15 minutes.',
  temp_password_expired: 'Ce mot de passe temporaire a expiré. Demandez-en un nouveau à un super administrateur.',
  rate_limited: 'Trop de tentatives. Réessayez dans quelques minutes.',
  weak_password: 'Mot de passe trop simple : choisissez-en un autre.',
  expired: 'Votre session a expiré. Reconnectez-vous.',
  network: 'Connexion impossible. Vérifiez le réseau et réessayez.',
  step_up_required: 'Cette action demande une nouvelle vérification de votre mot de passe et de votre code.',
  step_up_cancelled: 'Action annulée : la vérification n’a pas été faite.',
  super_admin_only: 'Cette action est réservée à un super administrateur.',
  phone_taken: 'Ce numéro est déjà associé à un compte.',
  email_taken: 'Cette adresse e-mail est déjà associée à un compte.',
  not_a_staff_role: 'Ce rôle ne peut pas être créé depuis cet écran.',
  user_not_found: 'Aucune personne trouvée avec ce numéro ou cet e-mail.',
  already_member: 'Cette personne a déjà ce rôle.',
  unknown_role: 'Ce rôle n’existe pas pour ce produit.',
  membership_not_found: 'Cette personne n’a pas ce rôle.',
  cannot_disable_self: 'Vous ne pouvez pas désactiver votre propre compte.',
  note_required: 'Une note d’au moins 10 caractères est obligatoire.',
  erased_account: 'Ce compte a été effacé : il ne peut plus être rendu.',
  invalid_input: 'Une information est incorrecte ou manquante.',
}

export function sentence(code, fallback = 'Une erreur est survenue. Réessayez.') {
  return Object.hasOwn(SENTENCES, code) ? SENTENCES[code] : fallback
}

// What the console says after an action went through.
export const DONE = {
  granted: 'Rôle donné.',
  removed: 'Rôle retiré.',
  disabled: 'Compte désactivé.',
  enabled: 'Compte rendu à la personne.',
  sessions: 'Sessions terminées.',
  activated: 'Numéro activé.',
  frozen: 'Le compte est gelé et ses sessions sont terminées.',
}
