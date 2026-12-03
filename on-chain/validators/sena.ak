use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval.{Interval}
use cardano/transaction.{OutputReference, Transaction, placeholder}
use helpers.{mock_output_reference}

// Seña: el cliente deposita ADA en la dirección de este script.
//   - Antes de la fecha límite, solo el comercio puede cobrarla.
//   - Pasada la fecha límite, solo el cliente puede recuperarla.
// Ver spec/sena.md.

pub type SenaDatum {
  /// Hash de la clave de pago del cliente.
  cliente: VerificationKeyHash,
  /// Hash de la clave de pago del dueño del comercio.
  comercio: VerificationKeyHash,
  /// Fecha límite: tiempo POSIX en milisegundos.
  limite: Int,
}

pub type SenaRedeemer {
  Cobrar
  Recuperar
}

// Alcanza con exigir firma y plazo: quien firma decide a dónde van los fondos,
// así que gastar varias señas juntas no permite una doble satisfacción.
validator sena {
  spend(
    datum: Option<SenaDatum>,
    redeemer: SenaRedeemer,
    _input: OutputReference,
    tx: Transaction,
  ) {
    expect Some(SenaDatum { cliente, comercio, limite }) = datum
    when redeemer is {
      // Todo el rango de validez tiene que ser anterior al límite.
      Cobrar -> and {
          list.has(tx.extra_signatories, comercio),
          interval.is_entirely_before(tx.validity_range, limite),
        }
      // Todo el rango de validez tiene que ser posterior al límite.
      Recuperar -> and {
          list.has(tx.extra_signatories, cliente),
          interval.is_entirely_after(tx.validity_range, limite),
        }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// ------------------------------------------------------------------------------

const test_cliente = #"11111111111111111111111111111111111111111111111111111111"

const test_comercio =
  #"22222222222222222222222222222222222222222222222222222222"

const test_extrano = #"33333333333333333333333333333333333333333333333333333333"

const test_limite = 1_000_000

const test_datum =
  SenaDatum {
    cliente: test_cliente,
    comercio: test_comercio,
    limite: test_limite,
  }

fn gastar(
  redeemer: SenaRedeemer,
  firmantes: List<VerificationKeyHash>,
  rango: Interval,
) -> Bool {
  let tx = Transaction {
    ..placeholder,
    extra_signatories: firmantes,
    validity_range: rango,
  }
  sena.spend(Some(test_datum), redeemer, mock_output_reference(0), tx)
}

// Cobrar

test cobrar_comercio_antes_del_limite() {
  gastar(Cobrar, [test_comercio], interval.before(test_limite - 1))
}

// El extremo superior que arma el ledger es exclusivo: llega justo al límite.
test cobrar_rango_termina_justo_en_el_limite() {
  gastar(Cobrar, [test_comercio], interval.entirely_before(test_limite))
}

test cobrar_con_varias_firmas() {
  gastar(
    Cobrar,
    [test_extrano, test_comercio],
    interval.before(test_limite - 1),
  )
}

test falla_cobrar_sin_firmas() {
  !gastar(Cobrar, [], interval.before(test_limite - 1))
}

test falla_cobrar_firma_cliente() {
  !gastar(Cobrar, [test_cliente], interval.before(test_limite - 1))
}

test falla_cobrar_firma_extrano() {
  !gastar(Cobrar, [test_extrano], interval.before(test_limite - 1))
}

test falla_cobrar_incluye_el_limite() {
  !gastar(Cobrar, [test_comercio], interval.before(test_limite))
}

test falla_cobrar_despues_del_limite() {
  !gastar(
    Cobrar,
    [test_comercio],
    interval.between(test_limite + 1, test_limite + 100),
  )
}

test falla_cobrar_sin_rango_de_validez() {
  !gastar(Cobrar, [test_comercio], interval.everything)
}

// Recuperar

test recuperar_cliente_despues_del_limite() {
  gastar(Recuperar, [test_cliente], interval.after(test_limite + 1))
}

test falla_recuperar_sin_firmas() {
  !gastar(Recuperar, [], interval.after(test_limite + 1))
}

test falla_recuperar_firma_comercio() {
  !gastar(Recuperar, [test_comercio], interval.after(test_limite + 1))
}

test falla_recuperar_firma_extrano() {
  !gastar(Recuperar, [test_extrano], interval.after(test_limite + 1))
}

test falla_recuperar_antes_del_limite() {
  !gastar(Recuperar, [test_cliente], interval.before(test_limite - 1))
}

test falla_recuperar_justo_en_el_limite() {
  !gastar(Recuperar, [test_cliente], interval.after(test_limite))
}

test falla_recuperar_rango_cruza_el_limite() {
  !gastar(
    Recuperar,
    [test_cliente],
    interval.between(test_limite - 100, test_limite + 100),
  )
}

test falla_recuperar_sin_rango_de_validez() {
  !gastar(Recuperar, [test_cliente], interval.everything)
}

// Datum

test falla_sin_datum() fail {
  let tx = Transaction {
    ..placeholder,
    extra_signatories: [test_comercio, test_cliente],
    validity_range: interval.before(test_limite - 1),
  }
  sena.spend(None, Cobrar, mock_output_reference(0), tx)
}
