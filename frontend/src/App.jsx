import { useEffect, useRef, useState } from 'react'
import Swal from 'sweetalert2'
import './App.css'

const money = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
})

const today = () => {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

const isStaff = (user) => user && ['Administrador', 'Estilista'].includes(user.role)
const isAdmin = (user) => user?.role === 'Administrador'

function useCartState() {
  const [cart, setCart] = useState(() => {
    const saved = localStorage.getItem('glamhub_cart')
    return saved ? JSON.parse(saved) : {}
  })

  useEffect(() => {
    localStorage.setItem('glamhub_cart', JSON.stringify(cart))
  }, [cart])

  return [cart, setCart]
}

async function apiRequest(action, { method = 'GET', data, csrf, formData } = {}) {
  const headers = { Accept: 'application/json' }
  if (csrf) headers['X-CSRF-Token'] = csrf
  if (data !== undefined) headers['Content-Type'] = 'application/json'

  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), 20000)
  let response
  try {
    response = await fetch(`./api.php?action=${encodeURIComponent(action)}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: formData || (data === undefined ? undefined : JSON.stringify(data)),
      cache: 'no-store',
      signal: controller.signal,
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('El servidor PHP tardó demasiado en responder. Revisa Apache, MySQL y la conexión a la base de datos.')
    }
    throw new Error('No se pudo conectar con Apache. Revisa que XAMPP y MySQL estén activos.')
  } finally {
    window.clearTimeout(timeoutId)
  }

  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error(`El servidor PHP devolvió una respuesta inválida (HTTP ${response.status}).`)
  }
  if (!response.ok) throw new Error(payload.error || `Error del servidor (HTTP ${response.status}).`)
  return payload
}

function serviceIcon(name) {
  if (/manicure|uñas|unas|cejas/i.test(name)) return '💅'
  if (/pedicure/i.test(name)) return '🦶'
  if (/pestañas|pestanas/i.test(name)) return '👁️'
  if (/facial|spa/i.test(name)) return '✨'
  if (/corte|peinado|alisado|balayage|tinte|lavado|secado|capilar/i.test(name)) return '💇'
  return '🌸'
}

function timeInMinutes(date, time) {
  const [hours, minutes] = time.split(':').map(Number)
  return new Date(`${date}T00:00:00`).getTime() / 60000 + hours * 60 + minutes
}

function dateLabel(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function App() {
  const [server, setServer] = useState({
    loading: true,
    error: '',
    user: null,
    users: [],
    services: [],
    appointments: [],
    finances: [],
    csrf: '',
  })
  const [cart, setCart] = useCartState()
  const [page, setPage] = useState('inicio')
  const [returnPage, setReturnPage] = useState('inicio')
  const [search, setSearch] = useState('')
  const [roleDrafts, setRoleDrafts] = useState({})
  const [cartDate, setCartDate] = useState(today())
  const [cartTime, setCartTime] = useState('09:00')
  const [profileTarget, setProfileTarget] = useState(null)
  const navMenu = useRef(null)

  const { user: currentUser, users, services, appointments, finances, csrf } = server
  const cartItems = services
    .filter((service) => cart[service.id] && service.active)
    .map((service) => ({ ...service, quantity: cart[service.id] }))
  const cartCount = cartItems.reduce((sum, item) => sum + item.quantity, 0)
  const cartTotal = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const cartDuration = cartItems.reduce((sum, item) => sum + item.duration * item.quantity, 0)

  const applyServerData = (data) => {
    setServer({
      loading: false,
      error: '',
      user: data.user || null,
      users: data.users || [],
      services: data.services || [],
      appointments: data.appointments || [],
      finances: data.finances || [],
      csrf: data.csrf || '',
    })
  }

  const refreshData = async () => {
    const data = await apiRequest('bootstrap')
    applyServerData(data)
    return data
  }

  useEffect(() => {
    let active = true
    apiRequest('bootstrap')
      .then((data) => {
        if (active) applyServerData(data)
      })
      .catch((error) => {
        if (active) setServer((current) => ({ ...current, loading: false, error: error.message }))
      })
    return () => { active = false }
  }, [])

  const go = (nextPage) => {
    setPage(nextPage)
    setSearch('')
    if (navMenu.current) navMenu.current.open = false
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const notice = (title, text, icon = 'success') =>
    Swal.fire({
      title,
      text,
      icon,
      confirmButtonText: 'Entendido',
      confirmButtonColor: '#8f78b5',
    })

  const reportApiError = (error) =>
    notice('No se pudo completar', error instanceof Error ? error.message : 'Error del servidor local.', 'error')

  const requireUser = (nextPage) => {
    if (currentUser) return true
    setReturnPage(nextPage)
    notice('Inicia sesión', 'Necesitas una cuenta para continuar.', 'info')
    go('login')
    return false
  }

  const changeCart = (serviceId, amount) => {
    setCart((current) => {
      const quantity = (current[serviceId] || 0) + amount
      const next = { ...current }
      if (quantity <= 0) delete next[serviceId]
      else next[serviceId] = quantity
      return next
    })
  }

  const addToCart = (service) => {
    changeCart(service.id, 1)
    Swal.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title: 'Servicio agregado al carrito',
      showConfirmButton: false,
      timer: 1800,
      timerProgressBar: true,
    })
  }

  const handleLogin = async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    try {
      const result = await apiRequest('login', {
        method: 'POST',
        csrf,
        data: {
          email: String(form.get('email')).trim(),
          password: String(form.get('password')),
        },
      })
      await refreshData()
      await notice('¡Qué bueno verte!', `Bienvenida/o, ${result.user.name}.`)
      go(returnPage)
    } catch (error) {
      await reportApiError(error)
    }
  }

  const handleRegister = async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    try {
      const result = await apiRequest('register', {
        method: 'POST',
        csrf,
        data: {
          name: String(form.get('name')).trim(),
          email: String(form.get('email')).trim(),
          phone: String(form.get('phone')).trim(),
          password: String(form.get('password')),
        },
      })
      await refreshData()
      await notice('Cuenta creada', `La cuenta de ${result.name} quedó registrada.`)
      go(currentUser ? 'usuarios' : 'login')
    } catch (error) {
      await reportApiError(error)
    }
  }

  const handleCheckout = async (event) => {
    event.preventDefault()
    if (!requireUser('carrito')) return
    const form = new FormData(event.currentTarget)
    const date = String(form.get('date'))
    const time = String(form.get('time'))
    const selected = new Date(`${date}T${time}:00`)
    if (!cartItems.length) {
      await notice('Carrito vacío', 'Agrega al menos un servicio antes de confirmar.', 'warning')
      return
    }
    if (
      !date || !time || selected < new Date() ||
      Number(time.slice(-2)) % 30 !== 0 ||
      cartDuration < 1 || cartDuration > 720 ||
      selected.getHours() * 60 + selected.getMinutes() + cartDuration >= 1440
    ) {
      await notice('Horario no válido', 'Elige una fecha futura y una hora en intervalos de 30 minutos. La cita debe terminar el mismo día.', 'warning')
      return
    }
    const start = timeInMinutes(date, time)
    const end = start + cartDuration
    const conflict = appointments.some((appointment) => {
      if (appointment.date !== date || ['Cancelada', 'Anulada'].includes(appointment.status)) return false
      const appointmentStart = timeInMinutes(date, appointment.time)
      const appointmentEnd = appointmentStart + (Number(appointment.duration) || 60)
      return appointmentStart < end && appointmentEnd > start
    })
    if (conflict) {
      await notice('Horario ocupado', 'Ese turno coincide con otra cita. Elige otra hora.', 'error')
      return
    }

    try {
      const result = await apiRequest('checkout', {
        method: 'POST',
        csrf,
        data: {
          date,
          time,
          items: cartItems.map((item) => ({ serviceId: item.id, quantity: item.quantity })),
        },
      })
      setCart({})
      await refreshData()
      await notice('Reserva confirmada', `Tu pedido #${result.orderId} quedó registrado en el servidor.`)
      go('citas')
    } catch (error) {
      await reportApiError(error)
    }
  }

  const handleAddService = async (event) => {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    try {
      await apiRequest('createService', {
        method: 'POST',
        csrf,
        data: {
          name: String(form.get('name')).trim(),
          description: String(form.get('description')).trim(),
          price: Number(form.get('price')),
          duration: Number(form.get('duration')),
        },
      })
      await refreshData()
      formElement.reset()
      await notice('Servicio agregado', 'El catálogo se actualizó en la base de datos.')
    } catch (error) {
      await reportApiError(error)
    }
  }

  const toggleService = async (service) => {
    try {
      await apiRequest('toggleService', {
        method: 'POST',
        csrf,
        data: { id: service.id },
      })
      await refreshData()
    } catch (error) {
      await reportApiError(error)
    }
  }

  const handleAddExpense = async (event) => {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    try {
      await apiRequest('expense', {
        method: 'POST',
        csrf,
        data: {
          name: String(form.get('name')).trim(),
          category: String(form.get('category')),
          amount: Number(form.get('amount')),
          date: String(form.get('date')),
        },
      })
      await refreshData()
      formElement.reset()
      await notice('Gasto registrado', 'El movimiento quedó guardado en Finanzas.')
    } catch (error) {
      await reportApiError(error)
    }
  }

  const updateAppointment = async (appointment, action) => {
    const result = await Swal.fire({
      title: action === 'realizar' ? '¿Marcar como realizada?' : '¿Cancelar esta cita?',
      text: action === 'realizar'
        ? 'El ingreso proyectado pasará a confirmado.'
        : 'El ingreso proyectado quedará anulado.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: action === 'realizar' ? 'Sí, realizada' : 'Sí, cancelar',
      cancelButtonText: 'Volver',
      confirmButtonColor: '#8f78b5',
    })
    if (!result.isConfirmed) return
    try {
      await apiRequest('appointment', {
        method: 'POST',
        csrf,
        data: { id: appointment.id, action },
      })
      await refreshData()
      await notice('Agenda actualizada', action === 'realizar'
        ? 'El ingreso quedó confirmado.'
        : 'La cita fue cancelada.')
    } catch (error) {
      await reportApiError(error)
    }
  }

  const saveUser = async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const target = profileTarget || currentUser
    try {
      await apiRequest('updateProfile', {
        method: 'POST',
        csrf,
        data: {
          id: target.id,
          name: String(form.get('name')).trim(),
          email: String(form.get('email')).trim(),
          phone: String(form.get('phone')).trim(),
        },
      })
      await refreshData()
      setProfileTarget(null)
      await notice('Perfil actualizado', 'Los cambios se guardaron en tu cuenta.')
      go(isAdmin(currentUser) && target.id !== currentUser.id ? 'usuarios' : 'perfil')
    } catch (error) {
      await reportApiError(error)
    }
  }

  const changeRole = async (user, role) => {
    if (role === user.role) return
    const result = await Swal.fire({
      title: '¿Cambiar rol?',
      text: `${user.name} pasará a tener el rol ${role}.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Guardar rol',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#8f78b5',
    })
    if (!result.isConfirmed) return
    try {
      await apiRequest('changeRole', {
        method: 'POST',
        csrf,
        data: { id: user.id, role },
      })
      await refreshData()
      setRoleDrafts((current) => {
        const next = { ...current }
        delete next[user.id]
        return next
      })
      await notice('Rol actualizado', `El nuevo rol es ${role}.`)
    } catch (error) {
      await reportApiError(error)
    }
  }

  const deleteUser = async (user) => {
    const result = await Swal.fire({
      title: '¿Eliminar usuario?',
      text: `Se eliminará la cuenta de ${user.name}.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Eliminar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#a34d62',
    })
    if (!result.isConfirmed) return
    try {
      await apiRequest('deleteUser', {
        method: 'POST',
        csrf,
        data: { id: user.id },
      })
      await refreshData()
      await notice('Usuario eliminado', 'La cuenta se eliminó correctamente.')
    } catch (error) {
      await reportApiError(error)
    }
  }

  const setProfilePhoto = async (event, target) => {
    const file = event.target.files?.[0]
    if (!file) return
    const formData = new FormData()
    formData.append('id', String(target.id))
    formData.append('photo', file)
    try {
      await apiRequest('uploadProfilePhoto', { method: 'POST', csrf, formData })
      await refreshData()
      await notice('Foto actualizada', 'La foto se guardó en tu perfil.')
    } catch (error) {
      await reportApiError(error)
      event.target.value = ''
    }
  }

  const removeProfilePhoto = async (target) => {
    try {
      await apiRequest('deleteProfilePhoto', {
        method: 'POST',
        csrf,
        data: { id: target.id },
      })
      await refreshData()
      await notice('Foto eliminada', 'La foto se quitó de tu perfil.')
    } catch (error) {
      await reportApiError(error)
    }
  }

  const logout = async () => {
    const result = await Swal.fire({
      title: '¿Cerrar sesión?',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Cerrar sesión',
      cancelButtonText: 'Seguir aquí',
      confirmButtonColor: '#8f78b5',
    })
    if (!result.isConfirmed) return
    try {
      await apiRequest('logout', { method: 'POST', csrf })
      await refreshData()
      go('inicio')
    } catch (error) {
      await reportApiError(error)
    }
  }

  const editUser = (user) => {
    setProfileTarget(user)
    go('editar-usuario')
  }

  const filteredServices = services.filter((service) => {
    const matchesText = `${service.name} ${service.description}`.toLowerCase().includes(search.toLowerCase())
    return matchesText && (isAdmin(currentUser) || service.active)
  })

  const monthlyReports = (() => {
    const periods = new Map()
    finances.forEach((item) => {
      const period = item.date.slice(0, 7)
      if (!periods.has(period)) {
        periods.set(period, { period, income: 0, expenses: 0, projectedIncome: 0 })
      }
      const report = periods.get(period)
      if (item.transaction === 'Ingreso') {
        if (item.status === 'Confirmado') report.income += item.amount
        if (['Proyectado', 'Confirmado'].includes(item.status)) report.projectedIncome += item.amount
      } else if (item.transaction === 'Gasto' && item.status === 'Confirmado') {
        report.expenses += item.amount
      }
    })
    return [...periods.values()].sort((a, b) => b.period.localeCompare(a.period))
  })()

  const Home = () => (
    <main className="hero">
      <div className="overlay" />
      <div className="hero-content">
        <h1>Bienvenida a <span>Glam Hub</span></h1>
        <p>Donde tu belleza cobra vida con un toque de magia</p>
        <button className="button" onClick={() => go('servicios')}>Ver servicios</button>
      </div>
    </main>
  )

  const Services = () => (
    <main className="services-container">
      <header className="services-header">
        <h1>Nuestros servicios</h1>
        <p>Servicios y tratamientos para cuidar tu belleza.</p>
      </header>
      {isAdmin(currentUser) && (
        <section className="service-admin-panel" aria-labelledby="service-admin-heading">
          <h2 id="service-admin-heading">Administrar catálogo</h2>
          <form className="service-admin-form" onSubmit={handleAddService}>
            <label>Nombre<input name="name" maxLength="100" required /></label>
            <label>Descripción<input name="description" maxLength="200" required /></label>
            <label>Precio COP<input name="price" type="number" min="0" step="1" required /></label>
            <label>Duración (min)<input name="duration" type="number" min="15" max="720" step="15" defaultValue="60" required /></label>
            <button type="submit">Agregar servicio</button>
          </form>
        </section>
      )}
      <div className="services-grid">
        {filteredServices.map((service) => (
          <article className="service-card" key={service.id}>
            {!service.active && <span className="service-tag service-inactive-tag">Retirado del catálogo</span>}
            <div className="service-icon" aria-hidden="true">{serviceIcon(service.name)}</div>
            <span className="service-tag">Servicio de belleza</span>
            <h2>{service.name}</h2>
            <p>{service.description}</p>
            <div className="service-price">{money.format(service.price)} COP</div>
            {service.active && <button className="service-add-button" onClick={() => addToCart(service)}>Agregar al carrito</button>}
            {isAdmin(currentUser) && (
              <form className="service-admin-toggle" onSubmit={(event) => { event.preventDefault(); toggleService(service) }}>
                <button type="submit">{service.active ? 'Retirar del catálogo' : 'Reactivar servicio'}</button>
              </form>
            )}
          </article>
        ))}
        {filteredServices.length === 0 && <p className="services-empty">No hay servicios disponibles en este momento.</p>}
      </div>
    </main>
  )

  const Cart = () => (
    <main className="cart-container">
      <section className="cart-panel">
        <h1>Mi carrito</h1>
        {!cartItems.length ? (
          <>
            <p className="cart-empty">Tu carrito está vacío.</p>
            <div className="cart-actions"><button className="cart-action secondary" onClick={() => go('servicios')}>Ver servicios</button></div>
          </>
        ) : (
          <>
            <div className="cart-items">
              {cartItems.map((item) => (
                <article className="cart-item" key={item.id}>
                  <div className="cart-item-info">
                    <strong>{item.name}</strong>
                    <p>{item.description}</p>
                    <div className="quantity-control">
                      <button type="button" aria-label={`Quitar uno de ${item.name}`} onClick={() => changeCart(item.id, -1)}>−</button>
                      <span className="cart-quantity">Cantidad: {item.quantity}</span>
                      <button type="button" aria-label={`Agregar uno de ${item.name}`} onClick={() => changeCart(item.id, 1)}>+</button>
                    </div>
                  </div>
                  <span className="cart-price">{money.format(item.price * item.quantity)} COP</span>
                  <button className="cart-remove" onClick={() => changeCart(item.id, -item.quantity)}>Eliminar</button>
                </article>
              ))}
            </div>
            <div className="cart-summary"><span>Total</span><span>{money.format(cartTotal)} COP</span></div>
            {currentUser ? (
              <form className="cart-checkout-form" onSubmit={handleCheckout}>
                <p className="cart-account-summary">{currentUser.name} · {currentUser.email}</p>
                <div className="cart-appointment-fields">
                  <label>Fecha de la cita<input type="date" name="date" min={today()} value={cartDate} onChange={(event) => setCartDate(event.target.value)} required /></label>
                  <label>Hora de inicio<input type="time" name="time" step="1800" value={cartTime} onChange={(event) => setCartTime(event.target.value)} required /></label>
                </div>
                <div className="cart-actions">
                  <button className="cart-action secondary" type="button" onClick={() => go('servicios')}>Seguir comprando</button>
                  <button className="cart-action" type="submit">Confirmar pedido</button>
                </div>
              </form>
            ) : (
              <>
                <p className="cart-login-prompt">Inicia sesión para guardar la compra en tus citas.</p>
                <div className="cart-actions">
                  <button className="cart-action secondary" onClick={() => go('servicios')}>Seguir comprando</button>
                  <button className="cart-action" onClick={() => requireUser('carrito')}>Iniciar sesión para comprar</button>
                </div>
              </>
            )}
          </>
        )}
      </section>
    </main>
  )

  const Appointments = () => {
    const myAppointments = appointments
      .filter((item) => item.userId === currentUser?.id)
      .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))
    return (
      <main className="container account-container">
        <h1>Mis citas y compras</h1>
        <section className="account-details" aria-labelledby="account-heading">
          <h2 id="account-heading">Información de usuario</h2>
          <dl>
            <div><dt>Nombre</dt><dd>{currentUser.name}</dd></div>
            <div><dt>Correo</dt><dd>{currentUser.email}</dd></div>
            <div><dt>Teléfono</dt><dd>{currentUser.phone || 'No registrado'}</dd></div>
          </dl>
        </section>
        <section className="account-appointments" aria-labelledby="appointments-heading">
          <h2 id="appointments-heading">Registros asociados a tu cuenta</h2>
          {myAppointments.length === 0 ? <p className="empty">Todavía no tienes citas ni compras registradas.</p> : (
            <div className="table-wrapper">
              <table>
                <thead><tr><th>Fecha</th><th>Hora</th><th>Detalle</th><th>Duración</th><th>Estado</th><th>Pedido</th></tr></thead>
                <tbody>{myAppointments.map((item) => (
                  <tr key={item.id}>
                    <td>{dateLabel(item.date)}</td><td>{item.time}</td><td>{item.detail}</td>
                    <td>{item.duration} min</td><td>{item.status}</td>
                    <td>{item.orderId ? `#${item.orderId}` : 'Cita'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    )
  }

  const Finance = () => {
    const orderAppointments = appointments
      .filter((item) => item.orderId)
      .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))
    return (
      <main className="container finance-container">
        <h1>Finanzas y agenda</h1>
        <section className="finance-section">
          <h2>Registrar gasto</h2>
          <form className="finance-expense-form" onSubmit={handleAddExpense}>
            <label>Concepto<input name="name" maxLength="100" required /></label>
            <label>Categoría<select name="category"><option>Compra</option><option>Mantenimiento</option><option>Operación</option><option>Otro</option></select></label>
            <label>Monto (COP)<input name="amount" type="number" min="1" step="1" required /></label>
            <label>Fecha<input name="date" type="date" max={today()} defaultValue={today()} required /></label>
            <button type="submit">Guardar gasto</button>
          </form>
        </section>
        <section className="finance-section">
          <h2>Resumen mensual</h2>
          <div className="table-wrapper">
            <table><thead><tr><th>Periodo</th><th>Ingresos confirmados</th><th>Gastos</th><th>Ganancia real</th><th>Ingresos estimados</th><th>Ganancia estimada</th></tr></thead>
              <tbody>{monthlyReports.length === 0 ? <tr><td colSpan="6">Sin movimientos</td></tr> : monthlyReports.map((report) => (
                <tr key={report.period}>
                  <td>{report.period}</td><td>{money.format(report.income)}</td><td>{money.format(report.expenses)}</td>
                  <td>{money.format(report.income - report.expenses)}</td><td>{money.format(report.projectedIncome)}</td>
                  <td>{money.format(report.projectedIncome - report.expenses)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </section>
        <section className="finance-section">
          <h2>Citas de pedidos</h2>
          <div className="table-wrapper">
            <table><thead><tr><th>Fecha</th><th>Hora</th><th>Cliente</th><th>Detalle</th><th>Total</th><th>Estado</th><th>Ingreso</th><th>Acción</th></tr></thead>
              <tbody>{orderAppointments.length === 0 ? <tr><td colSpan="8">Todavía no hay pedidos.</td></tr> : orderAppointments.map((item) => {
                const customer = users.find((person) => person.id === item.userId)
                const finance = finances.find((entry) => entry.orderId === item.orderId)
                return (
                  <tr key={item.id}>
                    <td>{item.date}</td><td>{item.time}</td><td>{customer?.name || 'Cuenta eliminada'}</td>
                    <td>{item.detail}</td><td>{money.format(item.total)}</td><td>{item.status}</td>
                    <td>{finance?.status || 'Sin movimiento'}</td>
                    <td>{['Pendiente', 'Confirmada'].includes(item.status) ? (
                      <form className="finance-row-action" onSubmit={(event) => event.preventDefault()}>
                        <button type="button" onClick={() => updateAppointment(item, 'realizar')}>Realizada</button>
                        <button type="button" className="finance-cancel" onClick={() => updateAppointment(item, 'cancelar')}>Cancelar</button>
                      </form>
                    ) : 'Sin acciones'}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
        </section>
      </main>
    )
  }

  const Users = () => {
    return (
      <main className="container users-container">
        <h1>Usuarios registrados</h1>
        <button className="action-link" onClick={() => { setProfileTarget(null); go('registro') }}>Registrar usuario</button>
        <div className="table-wrapper">
          <table className="users-table">
            <thead><tr><th>ID</th><th>Nombre</th><th>Correo</th><th>Teléfono</th><th>Rol</th><th>Acción</th></tr></thead>
            <tbody>{users.map((person) => (
              <tr key={person.id}>
                <td>{person.id}</td><td>{person.name}</td><td>{person.email}</td><td>{person.phone || '—'}</td>
                <td>{person.role}</td>
                <td><div className="table-actions">
                  <button className="action-link" onClick={() => { setProfileTarget(person); go('perfil-usuario') }}>Ver</button>
                  <button className="action-link" onClick={() => editUser(person)}>Editar</button>
                  <form className="role-edit-form" onSubmit={(event) => {
                    event.preventDefault()
                    changeRole(person, roleDrafts[person.id] || person.role)
                  }}>
                    <label className="visually-hidden" htmlFor={`role-${person.id}`}>Rol de {person.name}</label>
                    <select id={`role-${person.id}`} value={roleDrafts[person.id] || person.role}
                      onChange={(event) => setRoleDrafts((current) => ({ ...current, [person.id]: event.target.value }))}>
                      <option>Cliente</option><option>Estilista</option><option>Administrador</option>
                    </select>
                    <button type="submit">Guardar rol</button>
                  </form>
                  <button type="button" onClick={() => deleteUser(person)}>Eliminar</button>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </main>
    )
  }

  const Profile = ({ target = currentUser } = {}) => {
    if (!target || (!isAdmin(currentUser) && target.id !== currentUser?.id)) {
      return <main className="container account-container"><p className="message error">No tienes permiso para consultar este perfil.</p></main>
    }
    const isOwner = target.id === currentUser?.id
    return (
      <main className="container account-container user-profile-container">
        <header className="user-profile-heading">
          <div className="user-profile-photo-wrap">
            {target.photoUrl
              ? <img className="user-profile-photo" src={target.photoUrl} alt={`Foto de ${target.name}`} />
              : <span className="user-profile-photo-placeholder" aria-hidden="true" />}
          </div>
          <p className="user-profile-kicker">Cuenta Glam Hub</p>
          <h1>Información del usuario</h1>
          <p>Perfil, acceso y datos de contacto.</p>
        </header>
        <section className="profile-section">
          <h2>Foto de perfil</h2>
          {isOwner && (
            <>
              <form className="profile-photo-form" onSubmit={(event) => event.preventDefault()}>
                <label htmlFor="profile-photo">Elige una imagen JPG, PNG o WebP</label>
                <input id="profile-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setProfilePhoto(event, target)} />
              </form>
              {target.photoUrl && <form className="profile-photo-remove-form" onSubmit={(event) => { event.preventDefault(); removeProfilePhoto(target) }}>
                <button className="profile-photo-remove" type="submit">Quitar foto</button>
              </form>}
            </>
          )}
          {!isOwner && <p>La foto solo puede cambiarla el titular de la cuenta.</p>}
        </section>
        <section className="profile-section">
          <h2>Perfil</h2>
          <dl className="profile-data">
            <div><dt>ID de usuario</dt><dd>#{target.id}</dd></div>
            <div><dt>Nombre</dt><dd>{target.name}</dd></div>
            <div><dt>Correo electrónico</dt><dd>{target.email}</dd></div>
            <div><dt>Teléfono</dt><dd>{target.phone || 'No registrado'}</dd></div>
          </dl>
        </section>
        <section className="profile-section">
          <h2>Cuenta</h2>
          <dl className="profile-data profile-data-compact"><div><dt>Rol</dt><dd>{target.role || target.roles?.join(', ') || 'Sin rol asignado'}</dd></div></dl>
          <p className="profile-note">El rol define los accesos disponibles dentro de Glam Hub.</p>
        </section>
        <section className="profile-section">
          <h2>Privacidad</h2>
          <p>La contraseña nunca se muestra. Este perfil solo está disponible para su titular y para usuarios administradores.</p>
          <p className="profile-note">Los datos de contacto se usan para identificar la cuenta y gestionar sus citas y pedidos.</p>
        </section>
        <section className="profile-section">
          <h2>Configuración</h2>
          <p>Actualiza el nombre, correo electrónico o teléfono asociados a esta cuenta.</p>
          <div className="profile-actions">
            <button className="action-link secondary-link" onClick={() => go(isAdmin(currentUser) && !isOwner ? 'usuarios' : 'citas')}>Volver</button>
            {(isOwner || isAdmin(currentUser)) && <button className="action-link" onClick={() => editUser(target)}>Editar perfil</button>}
            {isOwner && <button className="action-link profile-secondary-action" onClick={() => go('citas')}>Mis citas</button>}
          </div>
        </section>
      </main>
    )
  }

  const EditUser = () => {
    const target = profileTarget || currentUser
    if (!target || (!isAdmin(currentUser) && target.id !== currentUser?.id)) {
      return <main className="container form-container"><p className="message error">No se encontró el perfil solicitado.</p></main>
    }
    return (
      <main className="container form-container">
        <h1>Editar usuario</h1>
        <form onSubmit={saveUser}>
          <label>Nombre completo<input name="name" maxLength="100" defaultValue={target.name} required /></label>
          <label>Correo electrónico<input name="email" type="email" maxLength="150" defaultValue={target.email} required /></label>
          <label>Teléfono<input name="phone" maxLength="30" defaultValue={target.phone} /></label>
          <div className="buttons">
            <button type="submit">Guardar cambios</button>
            <button className="secondary-link" type="button" onClick={() => { setProfileTarget(null); go(isAdmin(currentUser) && target.id !== currentUser.id ? 'usuarios' : 'perfil') }}>Cancelar</button>
          </div>
        </form>
      </main>
    )
  }

  const Auth = ({ registering = false } = {}) => (
    <main className={registering ? 'container form-container' : 'auth-container'}>
      <section className="auth-panel">
        <h1>{registering ? 'Registrar usuario' : 'Iniciar sesión'}</h1>
        <p>{registering ? 'Crea tu cuenta en Glam Hub.' : 'Ingresa para continuar en Glam Hub.'}</p>
        <form onSubmit={registering ? handleRegister : handleLogin}>
          {registering && <label>Nombre completo<input name="name" autoComplete="name" maxLength="100" required /></label>}
          <label>Correo electrónico<input name="email" type="email" autoComplete="email" maxLength="150" required /></label>
          {registering && <label>Contraseña<input name="password" type="password" minLength="6" autoComplete="new-password" required /></label>}
          {!registering && <label>Contraseña<input name="password" type="password" autoComplete="current-password" required /></label>}
          {registering && <label>Teléfono<input name="phone" maxLength="30" autoComplete="tel" /></label>}
          <button className="auth-submit" type="submit">{registering ? 'Registrar usuario' : 'Ingresar'}</button>
        </form>
        <button className="auth-register-link" onClick={() => go(registering ? 'login' : 'registro')}>
          {registering ? '¿Ya tienes una cuenta? Inicia sesión' : '¿No tienes una cuenta? Regístrate'}
        </button>
      </section>
    </main>
  )

  const menuItem = (label, destination, divider = false) => (
    <li key={destination} className={divider ? 'nav-menu-divider' : undefined}>
      <a href={`#${destination}`} aria-current={page === destination ? 'page' : undefined}
        onClick={(event) => {
          event.preventDefault()
          if (destination === 'citas' && !currentUser) requireUser(destination)
          else go(destination)
        }}>
        {label}
      </a>
    </li>
  )

  const Header = () => (
    <nav className="navbar" aria-label="Navegación principal">
      <div className="navbar-container">
        <a className="logo" href="#inicio" onClick={(event) => { event.preventDefault(); go('inicio') }}>Glam Hub</a>
        <div className="navbar-tools">
          <details className="nav-menu" ref={navMenu} data-admin-page={['usuarios', 'finanzas'].includes(page) || undefined}>
            <summary aria-label="Abrir menú de navegación">
              <span>Menú</span><span className="nav-menu-chevron" aria-hidden="true" />
            </summary>
            <ul className="nav-menu-list">
              {menuItem('Inicio', 'inicio')}
              {menuItem('Servicios', 'servicios')}
              {menuItem(`Carrito (${cartCount})`, 'carrito')}
              {currentUser && menuItem('Mi perfil', 'perfil')}
              {menuItem(`Mis citas${currentUser ? ` (${currentUser.name})` : ''}`, 'citas')}
              {isAdmin(currentUser) && menuItem('Usuarios', 'usuarios', true)}
              {isStaff(currentUser) && menuItem('Finanzas', 'finanzas')}
              {currentUser
                ? <li className="nav-menu-divider"><a href="#salir" onClick={(event) => { event.preventDefault(); navMenu.current.open = false; logout() }}>Cerrar sesión</a></li>
                : <>{menuItem('Iniciar sesión', 'login', true)}{menuItem('Registrarse', 'registro')}</>}
            </ul>
          </details>
          <a className="profile-link" href={currentUser ? '#perfil' : '#login'}
            aria-label={currentUser ? `Abrir perfil de ${currentUser.name}` : 'Iniciar sesión'}
            title={currentUser ? `Abrir perfil de ${currentUser.name}` : 'Iniciar sesión'}
            aria-current={['perfil', 'perfil-usuario'].includes(page) ? 'page' : undefined}
            onClick={(event) => {
              event.preventDefault()
              if (currentUser) go('perfil')
              else go('login')
            }}>
            <span className="profile-avatar-icon" aria-hidden="true" />
            {currentUser?.photoUrl && <img className="profile-avatar-photo" src={currentUser.photoUrl} alt="" />}
          </a>
        </div>
      </div>
    </nav>
  )

  const pageContent = (() => {
    switch (page) {
      case 'servicios': return Services()
      case 'carrito': return Cart()
      case 'citas': return currentUser ? Appointments() : Auth()
      case 'finanzas': return isStaff(currentUser) ? Finance() : Home()
      case 'usuarios': return isAdmin(currentUser) ? Users() : Home()
      case 'perfil': return currentUser ? Profile() : Auth()
      case 'perfil-usuario': return profileTarget ? Profile({ target: profileTarget }) : Users()
      case 'editar-usuario': return EditUser()
      case 'login': return currentUser ? Home() : Auth()
      case 'registro': return currentUser ? Home() : Auth({ registering: true })
      default: return Home()
    }
  })()

  if (server.loading) {
    return <div className="app">{Header()}<main className="container"><p>Conectando con Glam Hub...</p></main></div>
  }

  if (server.error) {
    return (
      <main className="container connection-error">
        <h1>No se pudo conectar con Glam Hub</h1>
        <p className="message error">{server.error}</p>
        <p>Inicia Apache y MySQL en XAMPP, y confirma que la base <strong>glamhub</strong> esté importada.</p>
        <button onClick={() => window.location.reload()}>Volver a intentar</button>
      </main>
    )
  }

  return <div className="app">{Header()}{pageContent}</div>
}

export default App
