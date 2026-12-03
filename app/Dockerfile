# ---------- Etapa 1: compilación con Maven ----------
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /build
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src ./src
RUN mvn -q -B -DskipTests package

# ---------- Etapa 2: imagen de ejecución liviana ----------
FROM eclipse-temurin:21-jre
WORKDIR /app
# Seguridad: la aplicación NO se ejecuta como root dentro del contenedor
RUN useradd --system --uid 10001 mediturno
COPY --from=build /build/target/mediturno.jar app.jar
USER mediturno
EXPOSE 8080
ENV JAVA_OPTS="-Xms128m -Xmx384m -Duser.timezone=America/Guayaquil"
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]
