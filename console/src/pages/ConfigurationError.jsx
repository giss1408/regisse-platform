export default function ConfigurationError() {
  return (
    <div className="signin">
      <h1>Console de l’équipe</h1>
      <p className="error" role="alert">
        Cette version n’a pas l’adresse du service de connexion. Le site doit être construit avec VITE_AUTH_BASE.
      </p>
    </div>
  )
}
