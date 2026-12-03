package ec.udla.mediturno.dominio;

import jakarta.persistence.*;
import java.time.LocalDateTime;

@Entity
@Table(name = "turnos")
public class Turno {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "medico_id")
    private Medico medico;

    private LocalDateTime inicio;
    private LocalDateTime fin;

    private boolean bloqueado;

    protected Turno() { }

    public Turno(Medico medico, LocalDateTime inicio, LocalDateTime fin) {
        this.medico = medico;
        this.inicio = inicio;
        this.fin = fin;
    }

    public Long getId() { return id; }
    public Medico getMedico() { return medico; }
    public LocalDateTime getInicio() { return inicio; }
    public LocalDateTime getFin() { return fin; }
    public boolean isBloqueado() { return bloqueado; }
    public void setBloqueado(boolean bloqueado) { this.bloqueado = bloqueado; }
}
