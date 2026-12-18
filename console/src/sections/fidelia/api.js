import { ApiError, fideliaCall, fideliaUpload } from '../../api/session.js'

const MESSAGES = {
  account_blocked: 'Ce compte est suspendu.',
  already_exists: 'Cette personne ou ce commerce existe déjà.',
  invalid_input: 'Une information est incorrecte ou manquante.',
  network: 'Connexion impossible. Vérifiez le réseau et réessayez.',
  not_found: 'Élément introuvable.',
  step_up_required: 'Cette action demande une nouvelle vérification de votre mot de passe et de votre code.',
  venue_has_merchant: 'Ce commerce est déjà lié à un gérant.',
}

function withMessage(error) {
  if (!(error instanceof ApiError)) return error
  const message = MESSAGES[error.code] || (/^[a-z][a-z0-9_]*$/.test(error.code) ? 'L’action n’a pas abouti. Vérifiez les informations et réessayez.' : error.code)
  return new ApiError(error.status, error.code, message)
}

export async function api(path, options) {
  try {
    return await fideliaCall(path, options)
  } catch (error) {
    throw withMessage(error)
  }
}

export async function upload(path, file, onProgress) {
  try {
    return await fideliaUpload(path, file, onProgress)
  } catch (error) {
    throw withMessage(error)
  }
}
