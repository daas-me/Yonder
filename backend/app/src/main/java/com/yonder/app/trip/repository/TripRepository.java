package com.yonder.app.trip.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

import com.yonder.app.trip.entity.TripEntity;
import jakarta.persistence.LockModeType;

public interface TripRepository extends JpaRepository<TripEntity, String> {
    List<TripEntity> findAllByUser_EmailIgnoreCaseOrderByStartDateAsc(String email);
    Optional<TripEntity> findByIdAndUser_EmailIgnoreCase(String id, String email);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select t from TripEntity t where t.id = :id and t.user.id = (
                select u.id from UserEntity u where lower(u.email) = lower(:email)
            )
            """)
    Optional<TripEntity> lockOwned(String id, String email);
}
