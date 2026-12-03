package ec.udla.mediturno.dominio;

import jakarta.persistence.*;
import java.time.LocalDateTime;

@Entity
@Table(name = "citas")
public class Cita {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "turno_id")
    private Turno turno;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "medico_id")
    private Medico medico;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "paciente_id")
    private Usuario paciente;

    private LocalDateTime inicio;
    private LocalDateTime fin;

    @Enumerated(EnumType.STRING)
    private EstadoCita estado;

    private String motivo;
    private String instancia;

    @Column(name = "creada_en", updatable = false)
    private LocalDateTime creadaEn;

    @Column(name = "cancelada_en")
    private LocalDateTime canceladaEn;

    @Column(name = "reprogramada_desde")
    private Long reprogramadaDesde;

    protected Cita() { }

    public Cita(Turno turno, Usuario paciente, String motivo, String instancia) {
        this.turno = turno;
        this.medico = turno.getMedico();
        this.paciente = paciente;
        this.inicio = turno.getInicio();
        this.fin = turno.getFin();
        this.estado = EstadoCita.CONFIRMADA;
        this.motivo = motivo;
        this.instancia = instancia;
        this.creadaEn = LocalDateTime.now();
    }

    public void cancelar() {
        this.estado = EstadoCita.CANCELADA;
        this.canceladaEn = LocalDateTime.now();
    }

    public void marcar(EstadoCita nuevo) {
        this.estado = nuevo;
    }

    public boolean activa() {
        return estado != EstadoCita.CANCELADA;
    }

    public void setReprogramadaDesde(Long id) { this.reprogramadaDesde = id; }
    public Long getReprogramadaDesde() { return reprogramadaDesde; }

    public Long getId() { return id; }
    public Turno getTurno() { return turno; }
    public Medico getMedico() { return medico; }
    public Usuario getPaciente() { return paciente; }
    public LocalDateTime getInicio() { return inicio; }
    public LocalDateTime getFin() { return fin; }
    public EstadoCita getEstado() { return estado; }
    public String getMotivo() { return motivo; }
    public String getInstancia() { return instancia; }
    public LocalDateTime getCreadaEn() { return creadaEn; }
    public LocalDateTime getCanceladaEn() { return canceladaEn; }
}
