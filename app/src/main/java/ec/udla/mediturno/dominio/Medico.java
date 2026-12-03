package ec.udla.mediturno.dominio;

import jakarta.persistence.*;

@Entity
@Table(name = "medicos")
public class Medico {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @OneToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "usuario_id")
    private Usuario usuario;

    private String especialidad;
    private String consultorio;

    protected Medico() { }

    public Medico(Usuario usuario, String especialidad, String consultorio) {
        this.usuario = usuario;
        this.especialidad = especialidad;
        this.consultorio = consultorio;
    }

    public Long getId() { return id; }
    public Usuario getUsuario() { return usuario; }
    public String getEspecialidad() { return especialidad; }
    public String getConsultorio() { return consultorio; }
}
