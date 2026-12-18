import { ApiError, petitgomboCall, petitgomboPhoto } from '../../api/session.js'

const MESSAGES = {
  invalid_input: 'Une information est incorrecte ou manquante.',
  network: 'Connexion impossible. Vérifiez le réseau et réessayez.',
  not_found: 'Élément introuvable.',
  step_up_required: 'Cette action demande une nouvelle vérification de votre mot de passe et de votre code.',
  forbidden: 'Vous n’avez pas la permission d’effectuer cette action.',
}

function withMessage(error) {
  if (!(error instanceof ApiError)) return error
  const message = MESSAGES[error.code] || (/^[a-z][a-z0-9_]*$/.test(error.code) ? 'L’action n’a pas abouti. Vérifiez les informations et réessayez.' : error.code)
  return new ApiError(error.status, error.code, message)
}

export async function api(path, options) {
  try {
    return await petitgomboCall(path, options)
  } catch (error) {
    throw withMessage(error)
  }
}

export async function photo(path) {
  try {
    return await petitgomboPhoto(path)
  } catch (error) {
    throw withMessage(error)
  }
}
